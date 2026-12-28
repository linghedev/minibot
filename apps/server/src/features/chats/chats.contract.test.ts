/**
 * 对话、消息、任务和已读的契约测试：只经 HTTP 接口、`/ws` 的事件和假 runner 断言现在的行为。
 * `chats.routes.test.ts`、`messages.routes.test.ts`、`reads.routes.test.ts` 已经覆盖了主要流程；这里补的是没有逐字断言的报错原文、
 * 几处校验的先后、没有可用模型时替 Bot 说的话（逐字），以及任务失败时回复末尾那段说明和发出的事件。
 */
import assert from "node:assert/strict";
import { describe, test } from "node:test";
import type {
  Bot,
  Chat,
  Message,
  MessagePage,
  MessageSearchPage,
  ServerEvent,
  SessionState,
} from "@minibot/protocol/api";
import { eq } from "drizzle-orm";
import { bots, settings } from "#core/db/schema/index.ts";
import { testDeps, type TestDeps } from "#testing/app.ts";
import { testClient } from "#testing/client.ts";
import { skipWithoutDatabase, useTestDatabase } from "#testing/database.ts";
import { loginableProvider } from "#testing/models.ts";
import { FakeSocket, joinRunner } from "#testing/runner.ts";

const boss = { name: "老板", email: "boss@example.com", password: "correct horse" };

async function until(check: () => boolean | Promise<boolean>, ms = 5000) {
  const end = Date.now() + ms;
  while (!(await check())) {
    if (Date.now() > end) throw new Error("等的事情一直没有发生");
    await new Promise((r) => setTimeout(r, 5));
  }
}

const typesOf = (list: ServerEvent[]) =>
  list.map((e) => (e.type === "changed" ? `changed:${e.resource}` : e.type));

// 断言状态码和响应体（出错时是 `{ error: 原文 }`）。
const expect = (res: { status: number; body: unknown }, status: number, body: unknown) =>
  assert.deepEqual([res.status, res.body], [status, body]);

// 这一组测试按顺序进行，共用一套 server：主机 m1 上的「团队助手」Bot，一个群聊。
describe("对话和消息的契约", { skip: skipWithoutDatabase }, () => {
  const t = useTestDatabase();
  let deps: TestDeps;
  let web: ReturnType<typeof testClient>;
  let host: FakeSocket;
  let hostBot: Bot;
  let group: Chat;
  let page: FakeSocket;

  const seen = () => page.sent as ServerEvent[];
  const latest = async (chatId: string) =>
    (await web.get<MessagePage>(`/api/chats/${chatId}/messages`)).body.messages.at(-1)!;

  test("准备：主机连上，老板建账号，建一个群聊；先不选模型", async () => {
    deps = await testDeps(t.db);
    web = testClient(deps.http);
    host = await joinRunner(deps.hub);
    const setup = await web.post<SessionState>("/api/setup", boss);
    const who = await deps.authenticate(setup.setCookie[0]!.split(";")[0]!);
    page = new FakeSocket();
    deps.events.attach(page.asWebSocket(), who!);
    await until(async () => (await web.get<Bot[]>("/api/bots")).body.length === 1);
    [hostBot] = (await web.get<Bot[]>("/api/bots")).body as [Bot];
    group = (await web.post<Chat>("/api/chats", { name: "值班" })).body;
  });

  test("置顶按对话共享，重复置顶不重排，取消不删除消息", async () => {
    const path = `/api/chats/${group.id}`;
    const send = async (text: string) =>
      (await web.post<Message>(path + "/messages", { text })).body.id;
    const first = await send("会议链接");
    const second = await send("周五交付");
    const pins = async () =>
      (await web.get<{ text: string }[]>(path + "/pins")).body.map((item) => item.text);
    const set = (messageId: string, pinned: boolean) =>
      web.post(path + "/pins", { messageId, pinned });
    assert.equal(
      (await web.post(`/api/chats/${hostBot.chatId}/pins`, { messageId: first, pinned: true }))
        .status,
      404,
    );
    await set(first, true);
    assert.deepEqual(seen().at(-1), { type: "changed", resource: "pins", chatId: group.id });
    await set(second, true);
    await set(first, true);
    assert.deepEqual(await pins(), ["周五交付", "会议链接"]);
    await set(second, false);
    assert.deepEqual(await pins(), ["会议链接"]);
    assert.equal((await latest(group.id)).id, second);
    await set(first, false);
    assert.deepEqual(await pins(), []);
  });

  test("引用由 server 从同一对话取，原文的 @ 不会唤醒 Bot，重试能找到触发消息", async () => {
    const path = `/api/chats/${group.id}/messages`;
    const first = (await web.post<Message>(path, { text: "@团队助手 整理 80%_AB" })).body;
    assert.equal((await latest(group.id)).reference?.id, first.id);
    page.sent.length = 0;
    const reply = (await web.post<Message>(path, { text: "收到了", replyTo: first.id })).body;
    assert.deepEqual(reply.reference, {
      id: first.id,
      author: first.author,
      text: "@团队助手 整理 80%_AB",
    });
    assert.deepEqual(await latest(group.id), reply);
    assert.deepEqual(typesOf(seen()), ["message", "read"]);
    const bad = await web.post(`/api/chats/${hostBot.chatId}/messages`, {
      text: "跨对话",
      replyTo: first.id,
    });
    assert.equal(bad.status, 400);
    assert.equal((await web.get("/api/chats/search?q=%20")).status, 400);
    const found = await web.get<MessageSearchPage>("/api/chats/search?q=80%25_ab");
    assert.deepEqual(
      found.body.items.map((m) => m.id),
      [first.id],
    );
    assert.deepEqual(
      (await web.get<MessageSearchPage>(`/api/chats/search?q=80&chatId=${hostBot.chatId}`)).body
        .items,
      [],
    );
  });

  test("编辑和撤回同步更新跨页引用，保留原位置且不派发任务", async () => {
    const path = `/api/chats/${group.id}/messages`;
    const first = (await web.post<Message>(path, { text: "旧安排" })).body;
    const reply = (await web.post<Message>(path, { text: "收到", replyTo: first.id })).body;
    const url = `/api/messages/${first.id}`;
    page.sent.length = 0;
    const getQuote = async () =>
      (await web.get<MessagePage>(path + "?limit=1")).body.messages[0]!.reference;
    assert.equal((await web.patch(url, { action: "edit", text: "@团队助手 新安排" })).status, 200);
    assert.deepEqual(await getQuote(), {
      id: first.id,
      author: first.author,
      text: "@团队助手 新安排",
      revision: "edited",
    });
    assert.equal((await web.patch(url, { action: "recall" })).status, 200);
    assert.deepEqual(await getQuote(), {
      id: first.id,
      author: first.author,
      text: "消息已撤回",
      revision: "recalled",
    });
    const old = (await web.get<MessagePage>(path + "?before=" + reply.id)).body.messages.at(-1)!;
    assert.equal(old.id, first.id);
    assert.equal(old.revision, "recalled");
    assert.deepEqual(typesOf(seen()), ["message.revised", "message.revised"]);
    assert.equal((await web.patch(url, { action: "edit", text: "再改" })).status, 409);
    assert.equal((await web.post(path, { text: "迟到的回复", replyTo: first.id })).status, 400);
  });

  test("搜索正文时百分号和下划线按字面匹配，可以限定对话", async () => {
    const path = `/api/chats/${group.id}/messages`;
    const first = (await web.post<Message>(path, { text: "整理 75%_AB" })).body;
    await web.post<Message>(path, { text: "整理 75xAB" });
    assert.equal((await web.get("/api/chats/search?q=%20")).status, 400);
    const found = await web.get<MessageSearchPage>("/api/chats/search?q=75%25_ab");
    assert.deepEqual(
      found.body.items.map((m) => m.id),
      [first.id],
    );
    assert.deepEqual(
      (await web.get<MessageSearchPage>(`/api/chats/search?q=75&chatId=${hostBot.chatId}`)).body
        .items,
      [],
    );
  });

  test("搜索按时间翻页，一条消息只能命中一次", async () => {
    const path = `/api/chats/${group.id}/messages`;
    const ids: string[] = [];
    for (let i = 0; i < 21; i++) {
      const res = await web.post<Message>(path, { text: "查找会议记录 " + i + " 查找会议记录" });
      ids.push(res.body.id);
    }
    await web.post(`/api/chats/${hostBot.chatId}/messages`, { text: "查找会议记录，另一个对话" });
    const url = `/api/chats/search?chatId=${group.id}&q=` + encodeURIComponent("查找会议记录");
    const first = (await web.get<MessageSearchPage>(url)).body;
    assert.deepEqual(first.items[0]?.author, (await latest(group.id)).author);
    assert.equal(first.hasMore, true);
    assert.equal(first.items.length, 20);
    const second = (await web.get<MessageSearchPage>(url + "&before=" + first.items.at(-1)!.id))
      .body;
    assert.equal(second.hasMore, false);
    assert.deepEqual(
      [...first.items, ...second.items].map((m) => m.id),
      ids.toReversed(),
    );
  });

  test("没有可用的模型：替 Bot 回一条只有说明的消息，原文逐字，不下发任务", async () => {
    const notice = async (text: string) => {
      page.sent.length = 0;
      const sent = await web.post<Message>(`/api/chats/${hostBot.chatId}/messages`, {
        text: "在吗",
      });
      assert.equal(sent.status, 200);
      const reply = await latest(hostBot.chatId);
      assert.deepEqual(
        [reply.author, reply.parts, "run" in reply],
        [{ kind: "bot", id: hostBot.id }, [{ kind: "notice", text }], false],
      );
      assert.deepEqual(typesOf(seen()), ["message", "message", "read"]);
    };
    await notice(
      "还没有选模型，未执行。到「设置」里选一个默认模型，或者在这个 Bot 的「设置」里单独给它选一个。",
    );
    await t.db.update(settings).set({ defaultModel: "faux/gone" });
    await notice(
      "默认模型 faux/gone 在 server 上已经没有了，未执行。到「设置」里重新选一个默认模型。",
    );
    await t.db.update(bots).set({ model: "faux/old" }).where(eq(bots.id, hostBot.id));
    await notice(
      "这个 Bot 选的模型 faux/old 在 server 上已经没有了，未执行。到它的「设置」里换一个模型。",
    );
    deps.models.registerNativeProvider(
      loginableProvider({
        id: "coldco",
        name: "ColdCo",
        models: ["c1"],
        envVar: "MINIBOT_TEST_CONTRACT_COLDCO_KEY",
      }),
    );
    await t.db.update(bots).set({ model: "coldco/c1" }).where(eq(bots.id, hostBot.id));
    await notice(
      "模型用不了，未执行：ColdCo 还没有接入，不能选它的模型 coldco/c1。先在设置里接入 ColdCo。",
    );
    assert.deepEqual(
      host.sent.filter((m) => m.type === "job"),
      [],
    );
    await t.db.update(bots).set({ model: null }).where(eq(bots.id, hostBot.id));
    assert.equal((await web.patch("/api/settings", { defaultModel: "faux/m" })).status, 200);
  });

  test("任务失败：runner 报的原因作为一段说明加在回复末尾，推给网页后再发 run", async () => {
    await web.post(`/api/chats/${hostBot.chatId}/messages`, { text: "看看磁盘" });
    const job = host.sent.filter((m) => m.type === "job").at(-1);
    const reply = await latest(hostBot.chatId);
    const preview = async () =>
      (await web.get<Chat[]>("/api/chats")).body.find((c) => c.id === hostBot.chatId)?.preview;
    assert.equal(await preview(), "正在处理");
    page.sent.length = 0;
    host.receive({
      type: "event",
      jobId: job.jobId,
      seq: 1,
      event: { kind: "text", text: "我看看。" },
    });
    host.receive({ type: "done", jobId: job.jobId, seq: 2, status: "failed", error: "磁盘满了" });
    const at = { chatId: hostBot.chatId, messageId: reply.id };
    const notice = { kind: "notice", text: "任务失败：磁盘满了" };
    assert.equal(await preview(), "我看看。");
    assert.deepEqual(typesOf(seen()), ["part", "part", "run", "changed:machines", "changed:bots"]);
    assert.deepEqual(seen()[1], { type: "part", ...at, index: 1, part: notice });
    const run = seen()[2];
    assert.ok(run?.type === "run");
    assert.deepEqual(
      [run.chatId, run.messageId, run.botId, run.run.status],
      [hostBot.chatId, reply.id, hostBot.id, "failed"],
    );
    await until(async () => (await latest(hostBot.chatId)).run?.status === "failed");
    assert.deepEqual((await latest(hostBot.chatId)).parts, [
      { kind: "text", text: "我看看。" },
      notice,
    ]);

    const path = `/api/messages/${reply.id}/retry`;
    const before = (await web.get<MessagePage>(`/api/chats/${hostBot.chatId}/messages`)).body;
    assert.equal((await web.post(path, {})).status, 400);
    assert.equal((await web.post(path, { runId: job.jobId, model: "faux/gone" })).status, 409);
    assert.deepEqual(await latest(hostBot.chatId), before.messages.at(-1));
    page.sent.length = 0;
    const results = await Promise.all(
      [1, 2].map(() => web.post(path, { runId: job.jobId, model: "faux/m2" })),
    );
    assert.deepEqual(results.map((r) => r.status).toSorted(), [200, 409]);
    const again = host.sent.filter((m) => m.type === "job").at(-1);
    assert.notEqual(again.jobId, job.jobId);
    assert.equal(again.model.id, "m2");
    assert.equal(again.sessionId, job.sessionId);
    assert.match(again.prompt, /对你说：\n\n看看磁盘$/);
    assert.deepEqual(typesOf(seen()), ["run", "changed:machines", "changed:bots"]);
    const started = seen()[0];
    assert.ok(started?.type === "run");
    const retryStep = { kind: "retry", mode: "manual", reason: notice.text };
    assert.deepEqual(started.retry, { previousRunId: job.jobId, parts: [retryStep] });
    assert.equal(started.messageId, reply.id);
    const after = (await web.get<MessagePage>(`/api/chats/${hostBot.chatId}/messages`)).body;
    assert.deepEqual(
      after.messages.map((m) => m.id),
      before.messages.map((m) => m.id),
    );
    assert.deepEqual(after.messages.at(-1), { ...reply, run: started.run, parts: [retryStep] });
    assert.equal((await web.post(path, { runId: again.jobId })).status, 409);
    // 没有原因时只写「任务失败。」。
    host.receive({ type: "done", jobId: again.jobId, seq: 1, status: "failed" });
    await until(async () => (await latest(hostBot.chatId)).run?.status === "failed");
    assert.deepEqual((await latest(hostBot.chatId)).parts, [
      retryStep,
      { kind: "notice", text: "任务失败。" },
    ]);
  });

  test("自动重试保留步骤，首次输出后清除倒计时，原任务继续执行", async () => {
    await web.post(`/api/chats/${hostBot.chatId}/messages`, { text: "查看本周计划" });
    const reply = await latest(hostBot.chatId);
    const jobId = reply.run!.id;
    page.sent.length = 0;
    const retryAt = Date.now() + 2000;
    host.receive({ type: "event", jobId, seq: 1, event: { kind: "text", text: "", retryAt } });
    const marker = { kind: "retry", mode: "auto", retryAt };
    assert.deepEqual(await latest(hostBot.chatId), {
      ...reply,
      parts: [marker],
      run: { ...reply.run, retryAt },
    });
    host.receive({ type: "event", jobId, seq: 2, event: { kind: "text", text: "已经恢复" } });
    assert.deepEqual(typesOf(seen()), ["run", "part", "run", "part"]);
    assert.deepEqual(
      seen().flatMap((e) => (e.type === "run" ? [e.run.retryAt] : [])),
      [retryAt, undefined],
    );
    host.receive({ type: "done", jobId, seq: 3, status: "succeeded" });
    await deps.runs.settled();
    const done = await latest(hostBot.chatId);
    assert.equal(done.run?.id, jobId);
    assert.equal(done.run?.retryAt, undefined);
    assert.deepEqual(done.parts, [marker, { kind: "text", text: "已经恢复" }]);
  });

  test("重试读取原文和引用，保留只读步骤，写入失败不能直接重放", async () => {
    const path = `/api/chats/${group.id}/messages`;
    const note = (await web.post<Message>(path, { text: "只查看本周" })).body;
    const sent = (
      await web.post<Message>(path, {
        text: "@团队助手 " + "长".repeat(1100) + "末尾的要求",
        replyTo: note.id,
      })
    ).body;
    const reply = await latest(group.id);
    const jobId = reply.run!.id;
    const retry = `/api/messages/${reply.id}/retry`;
    assert.equal(reply.reference?.id, sent.id);
    assert.doesNotMatch(reply.reference!.text, /末尾的要求/);
    const job = host.sent.filter((m) => m.type === "job").at(-1);
    assert.equal(job.model.id, "m");
    host.receive({
      type: "event",
      jobId,
      seq: 1,
      event: { kind: "tool_start", id: "t", name: "read", args: { path: "a.txt" } },
    });
    host.receive({
      type: "event",
      jobId,
      seq: 2,
      event: { kind: "tool_end", id: "t", ok: true, output: "内容" },
    });
    host.receive({ type: "done", jobId, seq: 3, status: "failed", error: "timeout" });
    assert.equal((await web.post(retry, { runId: jobId })).status, 200);
    const again = host.sent.filter((m) => m.type === "job").at(-1);
    assert.match(again.prompt, /引用的消息：\n> 只查看本周/);
    assert.match(again.prompt, /末尾的要求$/);
    assert.deepEqual((await latest(group.id)).parts[1], {
      kind: "retry",
      mode: "manual",
      reason: "任务失败：timeout",
    });
    host.receive({
      type: "event",
      jobId: again.jobId,
      seq: 1,
      event: { kind: "tool_start", id: "t", name: "write", args: { path: "a.txt" } },
    });
    host.receive({
      type: "event",
      jobId: again.jobId,
      seq: 2,
      event: { kind: "tool_end", id: "t", ok: false, output: "写入中断" },
    });
    host.receive({ type: "done", jobId: again.jobId, seq: 3, status: "failed", error: "连接中断" });
    await deps.runs.settled();
    const failed = await latest(group.id);
    assert.deepEqual(
      failed.parts.map((p) => (p.kind === "tool" ? [p.tool, p.output] : p.kind)),
      [["read", "内容"], "retry", ["write", "写入中断"], "notice"],
    );
    expect(await web.post(retry, { runId: again.jobId }), 409, { error: "请先核对已执行的操作" });
    assert.deepEqual(await latest(group.id), failed);
  });

  test("未派发的回复可以在配置恢复后重试，不能把重试当成插话", async () => {
    const path = `/api/chats/${hostBot.chatId}/messages`;
    await t.db.update(settings).set({ defaultModel: null });
    await web.post(path, { text: "帮忙整理" });
    const reply = await latest(hostBot.chatId);
    assert.equal(reply.run, undefined);
    const retry = `/api/messages/${reply.id}/retry`;
    assert.equal((await web.post(retry, { runId: null })).status, 409);
    assert.deepEqual(await latest(hostBot.chatId), reply);
    await t.db.update(settings).set({ defaultModel: "faux/m" });
    await web.post(path, { text: "另一件事" });
    const other = await latest(hostBot.chatId);
    expect(await web.post(retry, { runId: null }), 409, { error: "这个 Bot 还在处理当前对话" });
    assert.notEqual(host.sent.at(-1)?.type, "steer");
    host.receive({ type: "done", jobId: other.run!.id, seq: 1, status: "succeeded" });
    await deps.runs.settled();
    assert.equal((await web.post(retry, { runId: null })).status, 200);
    const again = host.sent.filter((m) => m.type === "job").at(-1);
    assert.match(again.prompt, /帮忙整理$/);
    host.receive({ type: "done", jobId: again.jobId, seq: 1, status: "succeeded" });
    await deps.runs.settled();
    assert.equal((await latest(hostBot.chatId)).id, other.id);
    assert.equal((await web.post(retry, { runId: again.jobId })).status, 409);
  });

  test("GET /chats/:id/impact、DELETE /chats/:id：没有这个群聊 404，原文逐字", async () => {
    expect(await web.get("/api/chats/nope/impact"), 404, { error: "没有这个群聊" });
    expect(await web.delete("/api/chats/nope"), 404, { error: "没有这个群聊" });
  });

  test("GET /chats/:id/messages：没有这个对话 404；limit 写错时先报 limit", async () => {
    expect(await web.get("/api/chats/nope/messages"), 404, { error: "没有这个对话" });
    // limit 写错时先报 limit，不看对话在不在。
    expect(await web.get("/api/chats/nope/messages?limit=0"), 400, {
      error: "limit 要是 1 到 200 之间的整数",
    });
    expect(await web.get(`/api/chats/${group.id}/messages?before=nope`), 400, {
      error: "before 不是这个对话里的消息",
    });
  });

  test("POST /chats/:id/messages：先校验附件、再校验文字、最后看对话在不在", async () => {
    expect(await web.post(`/api/chats/${group.id}/messages`, ["x"]), 400, {
      error: "请求体必须是一个 JSON 对象",
    });
    expect(await web.post(`/api/chats/${group.id}/messages`, { attachments: "x" }), 400, {
      error: "附件要是文件 id 的列表",
    });
    expect(await web.post("/api/chats/nope/messages", { text: " " }), 400, {
      error: "请填写消息",
    });
    expect(
      await web.post("/api/chats/nope/messages", { text: "hi", attachments: ["a", "a"] }),
      400,
      {
        error: "附件里有重复的文件",
      },
    );
    expect(await web.post("/api/chats/nope/messages", { text: "hi" }), 404, {
      error: "没有这个对话",
    });
  });

  test("POST /chats/:id/read：先校验请求体，再看对话在不在、messageId 是不是这个对话里的；原文逐字", async () => {
    expect(await web.post(`/api/chats/${group.id}/read`, "x"), 400, {
      error: "请求体必须是一个 JSON 对象",
    });
    // 请求体的写法先于对话在不在：对话不存在、请求体又缺 messageId 时，报的是请求体。
    expect(await web.post("/api/chats/nope/read", {}), 400, {
      error: "messageId 要是这个对话里一条消息的 id",
    });
    expect(await web.post("/api/chats/nope/read", { messageId: "m" }), 404, {
      error: "没有这个对话",
    });
    expect(await web.post(`/api/chats/${group.id}/read`, { messageId: "" }), 400, {
      error: "messageId 要是这个对话里一条消息的 id",
    });
    const elsewhere = await latest(hostBot.chatId);
    expect(await web.post(`/api/chats/${group.id}/read`, { messageId: elsewhere.id }), 400, {
      error: "messageId 不是这个对话里的消息",
    });
  });
});

describe("消息转发", { skip: skipWithoutDatabase }, () => {
  const t = useTestDatabase();
  test("跨群和 Bot 一起转发，失效目标整批拒绝，原文不截断也不派发任务", async () => {
    const deps = await testDeps(t.db);
    const web = testClient(deps.http);
    const host = await joinRunner(deps.hub);
    await web.post("/api/setup", boss);
    await until(async () => (await web.get<Bot[]>("/api/bots")).body.length === 1);
    const [bot] = (await web.get<Bot[]>("/api/bots")).body;
    const group = async (name: string) => (await web.post<Chat>("/api/chats", { name })).body;
    const source = await group("研究");
    const target = await group("公告");
    const text = "结论".repeat(800);
    const original = (await web.post<Message>(`/api/chats/${source.id}/messages`, { text })).body;
    const path = `/api/messages/${original.id}/forward`;
    const forward = (...chatIds: string[]) =>
      web.post<Message[]>(path, { chatIds, note: "  请查阅  " });
    const history = async () =>
      (await web.get<MessagePage>(`/api/chats/${target.id}/messages`)).body.messages;
    assert.equal(
      (await testClient(deps.http).post(path, { chatIds: [target.id], note: "" })).status,
      401,
    );
    for (const invalid of ["external-place", source.id, target.id])
      assert.equal((await forward(target.id, invalid)).status, 400);
    assert.deepEqual(await history(), []);
    const result = await forward(target.id, bot!.chatId);
    assert.equal(result.status, 200, JSON.stringify(result.body));
    assert.deepEqual(
      result.body.map((m) => m.chatId),
      [target.id, bot!.chatId],
    );
    assert.deepEqual(await history(), [result.body[0]]);
    for (const m of result.body) {
      assert.deepEqual(m.parts, [
        { kind: "text", text: "请查阅" },
        { kind: "text", text },
      ]);
      assert.deepEqual(m.reference, {
        id: original.id,
        author: original.author,
        text: "研究",
        forward: { chatId: source.id, botId: null, files: [], hasNote: true },
      });
    }
    assert.equal(
      host.sent.some((m) => m.type === "job"),
      false,
    );
  });
});
