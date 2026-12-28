import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { REJECT_REASON } from "@minibot/protocol";
import type {
  Bot,
  Branch,
  Chat,
  Machine,
  Message,
  MessagePage,
  Part,
  ServerEvent,
} from "@minibot/protocol/api";
import { eq, sql } from "drizzle-orm";
import { bots, channels, messages, runs, settings } from "#core/db/schema/index.ts";
import { joinRunner, FakeSocket } from "#testing/runner.ts";
import { loginableProvider } from "#testing/models.ts";
import { skipWithoutDatabase, useTestDatabase } from "#testing/database.ts";
import { testClient } from "#testing/client.ts";
import { testDeps, type TestDeps } from "#testing/app.ts";
import type { EndedRun } from "./finish.service.ts";

const boss = { name: "老板", email: "boss@example.com", password: "correct horse" };

const jobsSent = (ws: FakeSocket) => ws.sent.filter((m) => m.type === "job");
const typesOf = (list: ServerEvent[]) =>
  list.map((e) => (e.type === "changed" ? `changed:${e.resource}` : e.type));
const texts = (parts: Part[]) =>
  parts.map((p) => (p.kind === "tool" ? p.target : "text" in p ? p.text : p.kind));
const lastJob = (ws: FakeSocket) => jobsSent(ws).at(-1);
const idsOf = (p: MessagePage) => p.messages.map((m) => m.id);

// 假扮 runner 的一头：按任务记着发到第几条事件。
function speaker(ws: () => FakeSocket) {
  const seqs = new Map<string, number>();
  const next = (jobId: string) => {
    seqs.set(jobId, (seqs.get(jobId) ?? 0) + 1);
    return seqs.get(jobId)!;
  };
  return {
    event: (jobId: string, event: unknown) =>
      ws().receive({ type: "event", jobId, seq: next(jobId), event }),
    done: (jobId: string, status = "succeeded", extra: Record<string, unknown> = {}) =>
      ws().receive({ type: "done", jobId, seq: next(jobId), status, ...extra }),
    say(jobId: string, text: string) {
      this.event(jobId, { kind: "text", text });
      this.done(jobId);
    },
  };
}

// 这一组测试按顺序进行，共用一套依赖：主机 m1 上是自动建的「团队助手」，file-server（m2）上是「备份助手」和「db-01」。
describe("消息和任务的接口", { skip: skipWithoutDatabase }, () => {
  const t = useTestDatabase();
  let deps: TestDeps;
  let web: ReturnType<typeof testClient>;
  let host: FakeSocket;
  let fileServer: FakeSocket;
  let hostBot: Bot;
  let backup: Bot;
  let db01: Bot;
  let group: Chat;
  const events: ServerEvent[] = [];
  const ended: EndedRun[] = [];
  const onHost = speaker(() => host);
  const onFileServer = speaker(() => fileServer);

  const send = (chatId: string, text: string) =>
    web.post<Message>(`/api/chats/${chatId}/messages`, { text });
  const page = async (chatId: string, query = "") =>
    (await web.get<MessagePage>(`/api/chats/${chatId}/messages${query}`)).body;
  const latest = async (chatId: string) => (await page(chatId)).messages.at(-1)!;
  const runRow = async (id: string) => (await t.db.select().from(runs).where(eq(runs.id, id)))[0];
  const messageRow = async (id: string) =>
    (await t.db.select().from(messages).where(eq(messages.id, id)))[0];

  test("没登录都是 401", async () => {
    deps = await testDeps(t.db);
    deps.runs.onEnded((run) => ended.push(run));
    const browser = new FakeSocket();
    deps.events.attach(browser.asWebSocket(), { sessionId: "s", member: { ...boss, id: "u" } });
    browser.send = (text) => void events.push(JSON.parse(text));
    web = testClient(deps.http);
    for (const res of [
      await web.get("/api/chats/c/messages"),
      await web.post("/api/chats/c/messages", { text: "hi" }),
      await web.post("/api/runs/r/stop"),
    ])
      assert.deepEqual([res.status, res.body], [401, { error: "请先登录" }]);

    host = await joinRunner(deps.hub);
    fileServer = await joinRunner(deps.hub, { machineId: "m2", name: "file-server", host: false });
    await deps.persist.settled();
    await web.post("/api/setup", boss);
    [hostBot] = (await web.get<Bot[]>("/api/bots")).body as [Bot];
    assert.equal(hostBot.name, "团队助手");
  });

  test("没有可用的模型：替 Bot 说明原因和去哪里设置，不下发任务", async () => {
    events.length = 0;
    const res = await send(hostBot.chatId, "这台机器现在什么情况");
    assert.equal(res.status, 200);
    const reply = await latest(hostBot.chatId);
    assert.deepEqual(reply.author, { kind: "bot", id: hostBot.id });
    assert.ok(!("run" in reply));
    assert.equal(reply.parts.length, 1);
    assert.equal(reply.parts[0]!.kind, "notice");
    assert.match(texts(reply.parts)[0]!, /^还没有选模型，未执行。到「设置」里选一个默认模型/);
    assert.deepEqual(typesOf(events), ["message", "message"]);
    assert.equal(jobsSent(host).length, 0);

    // 选的模型 server 上已经没有了，也是同样的处理。
    await t.db.update(settings).set({ defaultModel: "faux/gone" });
    await send(hostBot.chatId, "再问一次");
    assert.match(
      texts((await latest(hostBot.chatId)).parts)[0]!,
      /^默认模型 faux\/gone 在 server 上/,
    );
    await t.db.update(bots).set({ model: "faux/old" }).where(eq(bots.id, hostBot.id));
    await send(hostBot.chatId, "第三次");
    assert.match(
      texts((await latest(hostBot.chatId)).parts)[0]!,
      /^这个 Bot 选的模型 faux\/old 在/,
    );
    // 模型还在目录里，但它的 provider 没有接入（选好之后被退出了）：同样先说明原因。
    deps.models.registerNativeProvider(
      loginableProvider({
        id: "coldco",
        name: "ColdCo",
        models: ["c1"],
        envVar: "MINIBOT_TEST_COLDCO_KEY",
      }),
    );
    await t.db.update(bots).set({ model: "coldco/c1" }).where(eq(bots.id, hostBot.id));
    await send(hostBot.chatId, "第四次");
    assert.match(
      texts((await latest(hostBot.chatId)).parts)[0]!,
      /^模型用不了，未执行：ColdCo 还没有接入/,
    );
    assert.equal(jobsSent(host).length, 0);
    assert.equal((await t.db.select().from(runs)).length, 0);

    await t.db.update(bots).set({ model: null }).where(eq(bots.id, hostBot.id));
    await t.db.update(settings).set({ defaultModel: "faux/m", teamMemory: "周五不发版" });
  });

  test("发消息校验请求体；对话不存在 404", async () => {
    const cases: [unknown, string][] = [
      [{}, "请填写消息"],
      [{ text: 42 }, "请填写消息"],
      [{ text: "  \n " }, "请填写消息"],
      [{ text: "长".repeat(20_001) }, "消息不能超过 20000 个字符"],
    ];
    for (const [body, error] of cases) {
      const res = await web.post(`/api/chats/${hostBot.chatId}/messages`, body);
      assert.deepEqual([res.status, res.body], [400, { error }]);
    }
    const missing = await send("nope", "hi");
    assert.deepEqual([missing.status, missing.body], [404, { error: "没有这个对话" }]);
    assert.deepEqual((await web.get("/api/chats/nope/messages")).status, 404);
  });

  test("发消息时对话刚好被删（确认对话存在之后、存消息之前）：404，不是 500；不发 message 事件", async () => {
    const doomed = (await web.post<Chat>("/api/chats", { name: "要删的群" })).body;
    // 另开一个事务删掉这个群聊，先不提交：发消息那边照样查得到对话，存消息时检查外键要等这个事务结束，
    // 提交之后外键指向的行就没了。
    let commit!: () => void;
    const held = new Promise<void>((resolve) => (commit = resolve));
    let markDeleted!: () => void;
    const deleted = new Promise<void>((resolve) => (markDeleted = resolve));
    const deleting = t.db.transaction(async (tx) => {
      await tx.delete(channels).where(eq(channels.id, doomed.id));
      markDeleted();
      await held;
    });
    await deleted;
    events.length = 0;
    const sending = send(doomed.id, "还在吗");
    // 这个临时库里有连接在等锁，就是存消息的那条 insert 在等删除的事务结束；等到了才提交删除。
    const insertWaiting = async () =>
      (
        await t.db.execute(
          sql`select 1 from pg_stat_activity where datname = current_database() and wait_event_type = 'Lock'`,
        )
      ).length > 0;
    const end = Date.now() + 5000;
    while (!(await insertWaiting())) {
      if (Date.now() > end) throw new Error("存消息的 insert 一直没有等锁");
      await new Promise((r) => setTimeout(r, 5));
    }
    commit();
    await deleting;
    const res = await sending;
    assert.deepEqual([res.status, res.body], [404, { error: "没有这个对话" }]);
    assert.deepEqual(
      events.filter((e) => e.type === "message"),
      [],
    );
  });

  test("Bot 的对话：存下消息，写任务和一条空的回复，下发给它的机器；回复流式推给网页，结束时落库并从内存里清掉", async () => {
    events.length = 0;
    const before = Date.now();
    const res = await send(hostBot.chatId, "  这台机器现在什么情况 ");
    assert.equal(res.status, 200);
    const mine = res.body;
    assert.deepEqual(
      [mine.chatId, mine.author, mine.parts],
      [
        hostBot.chatId,
        { kind: "member", id: (await web.get<{ id: string }[]>("/api/members")).body[0]!.id },
        [{ kind: "text", text: "这台机器现在什么情况" }],
      ],
    );
    assert.ok(mine.createdAt >= before && !("run" in mine) && !("fireId" in mine));

    // 事件：成员的消息、Bot 的空回复（带执行中的任务），机器和 Bot 的列表要重新取。
    assert.deepEqual(typesOf(events), ["message", "message", "changed:machines", "changed:bots"]);
    assert.deepEqual(events[0], { type: "message", message: mine });
    const reply = (events[1] as Extract<ServerEvent, { type: "message" }>).message;
    assert.deepEqual(
      [reply.chatId, reply.author, reply.parts, reply.run?.status],
      [hostBot.chatId, { kind: "bot", id: hostBot.id }, [], "running"],
    );
    const runId = reply.run!.id;

    // 下发的内容：任务 id 就是 runs 的 id，会话 id 是对话的 id，带着 Bot、模型、团队记忆和拼好的提示词。
    const job = lastJob(host);
    assert.deepEqual(
      [job.jobId, job.sessionId, job.bot, job.model.id, job.teamMemory],
      [runId, hostBot.chatId, { id: hostBot.id, name: "团队助手", prompt: "" }, "m", "周五不发版"],
    );
    assert.match(
      job.prompt,
      /^【这次的消息】成员 老板（[\d-]+ [\d:]+）在你自己的对话里对你说：\n\n这台机器现在什么情况$/,
    );
    assert.equal(jobsSent(fileServer).length, 0);
    const row = (await runRow(runId))!;
    assert.deepEqual(
      [row.channelId, row.sessionId, row.botId, row.status, row.fireId, row.endedAt],
      [hostBot.chatId, hostBot.chatId, hostBot.id, "running", null, null],
    );
    assert.ok((await web.get<Bot[]>("/api/bots")).body[0]!.running);

    // 执行中：增量、写完的文字、工具调用的开始和结束。
    events.length = 0;
    const at = { chatId: hostBot.chatId, messageId: reply.id };
    onHost.event(runId, { kind: "delta", text: "我先" });
    onHost.event(runId, { kind: "delta", text: "看看" });
    onHost.event(runId, { kind: "text", text: "我先看看磁盘。" });
    onHost.event(runId, { kind: "tool_start", id: "t1", name: "bash", args: { command: "df -h" } });
    const tool = { kind: "tool", id: "t1", tool: "bash", target: "df -h" };
    assert.deepEqual(events, [
      { type: "part.delta", ...at, index: 0, text: "我先" },
      { type: "part.delta", ...at, index: 0, text: "看看" },
      { type: "part", ...at, index: 0, part: { kind: "text", text: "我先看看磁盘。" } },
      { type: "part", ...at, index: 1, part: { ...tool, state: "running" } },
    ]);
    onHost.event(runId, { kind: "tool_end", id: "t1", ok: true, output: "/dev/sda1 40%" });
    onHost.event(runId, { kind: "delta", text: "磁盘 4" });

    // 这时取消息：库里的回复还是空的，接口里是内存里到现在为止的内容，连同没写完的那段文字。
    assert.deepEqual((await messageRow(reply.id))!.parts, []);
    const during = await latest(hostBot.chatId);
    assert.deepEqual(during.parts, [
      { kind: "text", text: "我先看看磁盘。" },
      { ...tool, state: "ok", output: "/dev/sda1 40%" },
      { kind: "text", text: "磁盘 4" },
    ]);
    assert.deepEqual(during.run, { id: runId, status: "running", startedAt: reply.run!.startedAt });

    // 结束：用量来自模型转发处的统计。
    deps.hub.authorize(deps.hub.job(runId)!.token)!.onUsage({
      input: 1200,
      output: 80,
      cacheRead: 300,
      cacheWrite: 40,
      totalTokens: 1620,
      cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 },
    });
    onHost.event(runId, { kind: "text", text: "磁盘 40%，没满。" });
    events.length = 0;
    onHost.done(runId);
    assert.deepEqual(typesOf(events), ["run", "changed:machines", "changed:bots"]);
    // 上一行的 deepEqual 把 `events` 的类型收窄了，这里换回原来的类型再取。
    const finished = ((events as ServerEvent[])[0] as Extract<ServerEvent, { type: "run" }>).run;
    assert.deepEqual(events[0], { type: "run", ...at, botId: hostBot.id, run: finished });
    assert.equal(finished.status, "succeeded");
    assert.ok(finished.endedAt! >= finished.startedAt);
    // 写库之前取消息，看到的已经是最终内容。
    assert.equal((await latest(hostBot.chatId)).run?.status, "succeeded");

    await deps.runs.settled();
    const parts = [
      { kind: "text", text: "我先看看磁盘。" },
      { ...tool, state: "ok", output: "/dev/sda1 40%" },
      { kind: "text", text: "磁盘 40%，没满。" },
    ];
    assert.deepEqual((await messageRow(reply.id))!.parts, parts);
    const saved = (await runRow(runId))!;
    assert.deepEqual(
      [saved.status, saved.error, saved.endedAt?.getTime()],
      ["succeeded", null, finished.endedAt],
    );
    assert.deepEqual(
      [saved.inputTokens, saved.outputTokens, saved.cacheReadTokens, saved.cacheWriteTokens],
      [1200, 80, 300, 40],
    );
    assert.equal(deps.hub.job(runId), undefined);
    assert.deepEqual(deps.hub.running(), []);
    assert.ok(!(await web.get<Bot[]>("/api/bots")).body[0]!.running);
    const after = await latest(hostBot.chatId);
    assert.deepEqual([after.parts, after.run], [parts, finished]);
    assert.deepEqual(ended.splice(0), [
      {
        id: runId,
        chatId: hostBot.chatId,
        botId: hostBot.id,
        messageId: reply.id,
        status: "succeeded",
      },
    ]);

    // 结束之后才到的事件和重复的 done 都不再有任何效果。
    events.length = 0;
    onHost.event(runId, { kind: "text", text: "晚到的" });
    onHost.done(runId, "failed");
    await deps.runs.settled();
    assert.deepEqual(events, []);
    assert.equal((await runRow(runId))!.status, "succeeded");
  });

  test("同一个对话再发一条：接着同一个会话，提示词里不重复它已经读过的消息", async () => {
    await send(hostBot.chatId, "那内存呢");
    const job = lastJob(host);
    assert.equal(job.sessionId, hostBot.chatId);
    assert.match(job.prompt, /^【这次的消息】成员 老板（.+）在你自己的对话里对你说：\n\n那内存呢$/);
    onHost.say(job.jobId, "内存用了 3 GB。");
    await deps.runs.settled();
  });

  test("群聊：没有 @ 不触发任务；一条消息 @ 两个 Bot，各自在自己的机器上开任务、各自回复", async () => {
    const create = (name: string) =>
      web.post<Bot>("/api/bots", {
        machineId: "m2",
        name,
        prompt: `${name}的职责`,
        model: "faux/m2",
      });
    backup = (await create("备份助手")).body;
    db01 = (await create("db-01")).body;
    group = (await web.post<Chat>("/api/chats", { name: "巡检" })).body;

    events.length = 0;
    await send(group.id, "今天谁值班");
    await send(group.id, "@小王 你来看一下");
    assert.deepEqual(typesOf(events), ["message", "message"]);
    assert.equal((await page(group.id)).messages.length, 2);

    await send(group.id, "@团队助手 @备份助手，各自查一下磁盘，@团队助手 先来");
    const [first, second] = (await page(group.id)).messages.slice(-2) as [Message, Message];
    assert.deepEqual(
      [first.author, second.author],
      [
        { kind: "bot", id: hostBot.id },
        { kind: "bot", id: backup.id },
      ],
    );
    const hostJob = lastJob(host);
    const backupJob = lastJob(fileServer);
    assert.deepEqual([hostJob.jobId, backupJob.jobId], [first.run!.id, second.run!.id]);
    // 每个 Bot 在每个对话里是一段上下文：会话 id 是群聊的 id，不是它自己的对话的。
    assert.deepEqual([hostJob.sessionId, backupJob.sessionId], [group.id, group.id]);
    assert.deepEqual(backupJob.bot, { id: backup.id, name: "备份助手", prompt: "备份助手的职责" });
    assert.equal(backupJob.model.id, "m2");
    // 第一次在这个群聊里被唤醒：带上这里最近的消息作为背景。
    assert.match(
      backupJob.prompt,
      /^【背景】这是你在群聊「巡检」里的一段新的上下文。下面是这里最近的 2 条消息。[^\n]+\n\n成员 老板（.+）：\n今天谁值班\n\n成员 老板（.+）：\n@小王 你来看一下\n\n【这次的消息】成员 老板（.+）在群聊「巡检」里对你说：\n\n@团队助手 @备份助手，各自查一下磁盘，@团队助手 先来$/,
    );
    assert.equal(hostJob.prompt, backupJob.prompt);

    onFileServer.event(backupJob.jobId, { kind: "text", text: "我看看。" });
    onFileServer.event(backupJob.jobId, {
      kind: "tool_start",
      id: "t1",
      name: "bash",
      args: { command: "df -h /backup" },
    });
    onFileServer.event(backupJob.jobId, {
      kind: "tool_end",
      id: "t1",
      ok: true,
      output: "机密输出",
    });
    onFileServer.say(backupJob.jobId, "备份盘 61%。");
    onHost.say(hostJob.jobId, "主机磁盘 40%。");
    await deps.runs.settled();
  });

  test("只 @ 其中一个：它能读到另一个 Bot 刚才的回复（只有文字），读不到工具调用的输出", async () => {
    await send(group.id, "随口说一句");
    await send(group.id, "@团队助手 备份助手刚才说了什么");
    const job = lastJob(host);
    // 备份助手的回复和主机上一条回复几乎同时建好，但内容是在主机上次被唤醒之后才有的。
    assert.match(
      job.prompt,
      /^【背景】你上次在群聊「巡检」里发言之后，这里又有了下面 2 条消息。[^\n]+\n\nBot 备份助手（.+）：\n我看看。\n\n备份盘 61%。\n\n成员 老板（.+）：\n随口说一句\n\n【这次的消息】成员 老板（.+）在群聊「巡检」里对你说：\n\n@团队助手 备份助手刚才说了什么$/,
    );
    assert.ok(!job.prompt.includes("机密输出") && !job.prompt.includes("主机磁盘 40%"));
    onHost.say(job.jobId, "它说备份盘 61%。");

    // 反过来问备份助手：主机的两条回复都在它上次发言之后。
    await send(group.id, "@备份助手 团队助手说了什么");
    const other = lastJob(fileServer);
    assert.match(other.prompt, /下面 4 条消息。/);
    assert.match(other.prompt, /Bot 团队助手（.+）：\n主机磁盘 40%。\n\n/);
    assert.match(other.prompt, /Bot 团队助手（.+）：\n它说备份盘 61%。\n\n【这次的消息】/);
    assert.ok(!other.prompt.includes("备份盘 61%。\n\n成员"));
    onFileServer.say(other.jobId, "它说主机磁盘 40%。");
    await deps.runs.settled();
  });

  test("插话：Bot 正在这个对话里执行时，新消息交给那次任务，不产生新的回复；它在别的对话里照样开新任务", async () => {
    await send(group.id, "@备份助手 清一下旧备份");
    const running = lastJob(fileServer);
    const count = (await page(group.id)).messages.length;
    const sentBefore = fileServer.sent.length;

    events.length = 0;
    const res = await send(group.id, "@备份助手 只清 30 天以前的");
    assert.equal(res.status, 200);
    assert.deepEqual(typesOf(events), ["message", "run"]);
    const status = events.at(-1);
    assert.deepEqual(status?.type === "run" && status.run.inputs, [
      { messageId: res.body.id, state: "pending" },
    ]);
    assert.equal((await page(group.id)).messages.length, count + 1);
    assert.deepEqual(fileServer.sent.slice(sentBefore), [
      {
        type: "steer",
        jobId: running.jobId,
        messageId: res.body.id,
        text: fileServer.sent.at(-1).text,
      },
    ]);
    assert.match(
      fileServer.sent.at(-1).text,
      /^【插话】成员 老板（.+）在你执行的时候又说：\n\n@备份助手 只清 30 天以前的$/,
    );

    // 没 @ 它的消息不是插话；它自己的对话里是另一段上下文，并发开一个新任务。
    await send(group.id, "大家注意，下午要停电");
    assert.equal(fileServer.sent.length, sentBefore + 1);
    await send(backup.chatId, "你现在在忙什么");
    const own = lastJob(fileServer);
    assert.notEqual(own.jobId, running.jobId);
    assert.equal(own.sessionId, backup.chatId);
    assert.equal(deps.hub.running().length, 2);

    onFileServer.say(own.jobId, "在清旧备份。");
    onFileServer.event(running.jobId, { kind: "input", messageId: res.body.id, state: "applied" });
    onFileServer.say(running.jobId, "清掉了 12 个。");
    await deps.runs.settled();

    assert.deepEqual(
      (await page(group.id)).messages.find((m) => m.run?.id === running.jobId)?.run?.inputs,
      [{ messageId: res.body.id, state: "applied" }],
    );
    // 下一次在群聊里唤醒它：插话的那条它已经读过，不再放进背景；没 @ 它的那条是新的。
    await send(group.id, "@备份助手 还剩多少空间");
    const next = lastJob(fileServer);
    assert.match(
      next.prompt,
      /^【背景】你上次在群聊「巡检」里发言之后，这里又有了下面 1 条消息。[^\n]+\n\n成员 老板（.+）：\n大家注意，下午要停电\n\n【这次的消息】/,
    );
    onFileServer.say(next.jobId, "还剩 39%。");
    await deps.runs.settled();
  });

  test("历史检索只返回有权查看的正文、时间和原文链接，离开任务立即失效", async () => {
    await send(backup.chatId, "上次的报告里，统计时区是什么");
    const job = lastJob(fileServer);
    const source = deps.hub.running().find((j) => j.id === job.jobId)!;
    const caller = { ...source, jobId: job.jobId };
    const ownText = await deps.runs.searchHistory(caller, { query: "停电" });
    assert.deepEqual(JSON.parse(ownText).items, []);
    const all = JSON.parse(
      await deps.runs.searchHistory(caller, { query: "停电", scope: "available" }),
    );
    assert.equal(all.items[0].url, `/chats/${group.id}?message=${all.items[0].id}`);
    assert.match(all.items[0].text, /下午要停电/);
    assert.ok(Date.parse(all.items[0].at));
    const hidden = JSON.parse(
      await deps.runs.searchHistory(caller, { query: "还剩", before: all.items[0].id }),
    );
    assert.deepEqual(hidden.items, []);
    const after = JSON.parse(
      await deps.runs.searchHistory(caller, {
        query: "停电",
        scope: "available",
        before: all.items[0].id,
      }),
    );
    assert.equal(
      after.items.some((item: { id: string }) => item.id === all.items[0].id),
      false,
    );
    const early = JSON.parse(
      await deps.runs.searchHistory(caller, {
        query: "停电",
        scope: "available",
        until: "2001-01-01T00:00:00Z",
      }),
    );
    assert.deepEqual(early.items, []);
    await assert.rejects(
      deps.runs.searchHistory({ ...caller, botId: db01.id }, { query: "停电" }),
      /不能检索/,
    );
    const refused = JSON.parse(await deps.runs.searchHistory(caller, { query: "统计时区是什么" }));
    assert.deepEqual(refused.items, []);
    onFileServer.say(job.jobId, "已核对。");
    await deps.runs.settled();
    await assert.rejects(deps.runs.searchHistory(caller, { query: "停电" }), /不能检索/);
  });

  test("旧任务正在停止时不再打开同一个会话，也不在旧任务里遗留插话", async () => {
    await send(backup.chatId, "等待确认");
    const active = lastJob(fileServer);
    const count = jobsSent(fileServer).length;
    assert.equal((await web.post(`/api/runs/${active.jobId}/stop`)).status, 200);
    await send(backup.chatId, "再看明细");
    assert.equal(jobsSent(fileServer).length, count);
    assert.match(texts((await latest(backup.chatId)).parts).join(""), /正在停止.*未执行/);
    onFileServer.done(active.jobId, "cancelled");
    await deps.runs.settled();
    const previous = (await page(backup.chatId)).messages.find((m) => m.run?.id === active.jobId);
    assert.equal(previous?.run?.inputs, undefined);
  });

  test("插话只收到准备回执时不标成功，下次任务还能看到原文", async () => {
    await send(backup.chatId, "先查记录");
    const active = lastJob(fileServer);
    const added = await send(backup.chatId, "等一下，只看周五");
    onFileServer.event(active.jobId, {
      kind: "input",
      messageId: added.body.id,
      state: "accepted",
    });
    onFileServer.say(active.jobId, "之前的结果");
    await deps.runs.settled();
    const prior = (await page(backup.chatId)).messages.find((m) => m.run?.id === active.jobId);
    assert.equal(prior?.run?.status, "partial");
    await send(backup.chatId, "请按补充要求继续");
    const next = lastJob(fileServer);
    assert.match(next.prompt, /上次插话未确认送达.*只看周五/);
    onFileServer.say(next.jobId, "好的");
    await deps.runs.settled();
  });

  test("停止：任何成员都可以，机器在线时等 runner 报告；还在执行的工具调用改成 error；已经结束的也返回成功", async () => {
    await send(hostBot.chatId, "跑一个很慢的命令");
    const job = lastJob(host);
    const reply = await latest(hostBot.chatId);
    onHost.event(job.jobId, {
      kind: "tool_start",
      id: "t1",
      name: "bash",
      args: { command: "sleep 600" },
    });

    const other = testClient(deps.http);
    const invite = (await web.post<{ token: string }>("/api/invites")).body;
    await other.post(`/api/invites/${invite.token}/accept`, {
      name: "小王",
      email: "wang@example.com",
      password: "correct horse",
    });
    events.length = 0;
    assert.deepEqual((await other.post(`/api/runs/${job.jobId}/stop`)).body, { ok: true });
    assert.deepEqual(host.sent.at(-1), { type: "abort", jobId: job.jobId });
    assert.equal((await latest(hostBot.chatId)).run?.status, "running");

    onHost.done(job.jobId, "cancelled");
    const at = { chatId: hostBot.chatId, messageId: reply.id };
    const stopped = { kind: "tool", id: "t1", tool: "bash", target: "sleep 600", state: "error" };
    assert.deepEqual(typesOf(events), ["part", "run", "changed:machines", "changed:bots"]);
    assert.deepEqual(events[0], { type: "part", ...at, index: 0, part: stopped });
    assert.equal((events[1] as Extract<ServerEvent, { type: "run" }>).run.status, "cancelled");
    await deps.runs.settled();
    assert.deepEqual((await messageRow(reply.id))!.parts, [stopped]);
    assert.equal((await runRow(job.jobId))!.status, "cancelled");

    const sent = host.sent.length;
    assert.deepEqual((await web.post(`/api/runs/${job.jobId}/stop`)).body, { ok: true });
    assert.equal(host.sent.length, sent);
    const missing = await web.post("/api/runs/nope/stop");
    assert.deepEqual([missing.status, missing.body], [404, { error: "没有这个任务" }]);
    ended.length = 0;
  });

  test("群聊部分工作环境离线，只替不可用的 Bot 说明原因", async () => {
    const runsBefore = await t.db.select().from(runs).where(eq(runs.botId, backup.id));
    fileServer.close();
    await deps.persist.settled();
    events.length = 0;
    await send(group.id, "@备份助手 @团队助手 在吗");
    const [offline, online] = (await page(group.id)).messages.slice(-2) as [Message, Message];
    assert.deepEqual(offline.author, { kind: "bot", id: backup.id });
    assert.ok(!("run" in offline));
    assert.equal(offline.parts.length, 1);
    assert.equal(offline.parts[0]!.kind, "notice");
    assert.match(texts(offline.parts)[0]!, /^工作环境离线，未执行。最后在线：\d\d:\d\d。$/);
    assert.equal(online.run?.status, "running");
    assert.deepEqual(typesOf(events), [
      "message",
      "message",
      "message",
      "changed:machines",
      "changed:bots",
    ]);
    onHost.say(lastJob(host).jobId, "在。");
    await deps.runs.settled();
    assert.deepEqual(
      (await t.db.select().from(runs).where(eq(runs.botId, backup.id))).map((r) => r.id).toSorted(),
      runsBefore.map((r) => r.id).toSorted(),
    );
    fileServer = await joinRunner(deps.hub, { machineId: "m2", name: "file-server", host: false });
    await deps.persist.settled();
  });

  test("失联：机器断线期间，执行中的任务在接口和事件里是 lost，库里还是 running；重连后以 runner 报的为准", async () => {
    await send(backup.chatId, "整理一下备份目录");
    const kept = lastJob(fileServer);
    await send(group.id, "@db-01 查一下连接数");
    const dropped = lastJob(fileServer);
    onFileServer.event(kept.jobId, { kind: "text", text: "开始整理。" });
    const keptReply = await latest(backup.chatId);
    const droppedReply = await latest(group.id);

    events.length = 0;
    fileServer.close();
    const lostRuns = events.filter((e) => e.type === "run");
    assert.deepEqual(
      lostRuns.map((e) => [e.messageId, e.botId, e.run.status]),
      [
        [keptReply.id, backup.id, "lost"],
        [droppedReply.id, db01.id, "lost"],
      ],
    );
    assert.equal((await latest(backup.chatId)).run?.status, "lost");
    assert.deepEqual(texts((await latest(backup.chatId)).parts), ["开始整理。"]);
    assert.equal((await runRow(kept.jobId))!.status, "running");
    const machines = (await web.get<Machine[]>("/api/machines")).body;
    assert.deepEqual(machines.find((m) => m.id === "m2")!.lastRun?.status, "lost");
    // 失联的任务仍然算这个 Bot 在执行。
    assert.ok((await web.get<Bot[]>("/api/bots")).body.find((b) => b.id === backup.id)!.running);

    // 重连：runner 还报着的那个恢复成执行中，没再报的（runner 重启过）标成失败并写明原因。
    events.length = 0;
    fileServer = await joinRunner(deps.hub, {
      machineId: "m2",
      name: "file-server",
      host: false,
      running: [kept.jobId],
    });
    const at = { chatId: group.id, messageId: droppedReply.id };
    const notice = { kind: "notice", text: "任务失败：runner 重启，任务中断" };
    assert.deepEqual(
      events.filter((e) => e.type === "run" || e.type === "part"),
      [
        { type: "part", ...at, index: 0, part: notice },
        { type: "run", ...at, botId: db01.id, run: (await latest(group.id)).run },
        {
          type: "run",
          chatId: backup.chatId,
          messageId: keptReply.id,
          botId: backup.id,
          run: keptReply.run,
        },
      ],
    );
    assert.equal((await latest(group.id)).run?.status, "failed");
    await deps.runs.settled();
    const failed = (await runRow(dropped.jobId))!;
    assert.deepEqual([failed.status, failed.error], ["failed", "runner 重启，任务中断"]);
    assert.deepEqual((await messageRow(droppedReply.id))!.parts, [notice]);

    // 重连后 runner 补发 server 没确认过的事件：已经收到的（seq 1）被丢掉，任务照常结束。
    fileServer.receive({
      type: "event",
      jobId: kept.jobId,
      seq: 1,
      event: { kind: "text", text: "开始整理。" },
    });
    onFileServer.say(kept.jobId, "整理好了。");
    await deps.runs.settled();
    assert.deepEqual(texts((await latest(backup.chatId)).parts), ["开始整理。", "整理好了。"]);
    assert.equal((await runRow(kept.jobId))!.status, "succeeded");
    await deps.persist.settled();
  });

  test("失联时点停止：发不了 abort，任务立即标成已停止；机器重连后被要求停下", async () => {
    await send(backup.chatId, "再整理一遍");
    const job = lastJob(fileServer);
    fileServer.close();
    events.length = 0;
    assert.deepEqual((await web.post(`/api/runs/${job.jobId}/stop`)).body, { ok: true });
    assert.equal(events.find((e) => e.type === "run")?.run.status, "cancelled");
    await deps.runs.settled();
    assert.equal((await runRow(job.jobId))!.status, "cancelled");
    fileServer = await joinRunner(deps.hub, {
      machineId: "m2",
      name: "file-server",
      host: false,
      running: [job.jobId],
    });
    assert.deepEqual(fileServer.sent.at(-1), { type: "abort", jobId: job.jobId });
    onFileServer.done(job.jobId, "cancelled");
    assert.deepEqual(fileServer.sent.at(-1), { type: "ack", jobId: job.jobId });
    await deps.persist.settled();
    await deps.runs.settled();
  });

  test("编辑和撤回限发送者本人，引用随原文更新，不发新消息", async () => {
    const chat = (await web.post<Chat>("/api/chats", { name: "消息修改" })).body;
    const other = testClient(deps.http);
    const invite = (await web.post<{ token: string }>("/api/invites")).body;
    await other.post(`/api/invites/${invite.token}/accept`, {
      name: "小林",
      email: "lin161@example.com",
      password: "correct horse",
    });
    const sent = (await send(chat.id, "原稿161")).body;
    const list = `/api/chats/${chat.id}/messages`;
    const item = `/api/messages/${sent.id}`;
    assert.equal((await other.post(list, { text: "收到", replyTo: sent.id })).status, 200);
    events.length = 0;
    assert.equal((await other.patch(item, { text: "冒名" })).status, 404);
    assert.equal((await other.delete(item)).status, 404);
    assert.equal((await web.patch(item, { text: " " })).status, 400);
    const edited = await web.patch<Message>(item, { text: " 修订161 " });
    assert.equal(edited.status, 200);
    assert.equal(edited.body.editVersion, 1);
    assert.equal(edited.body.createdAt, sent.createdAt);
    assert.deepEqual(edited.body.parts, [{ kind: "text", text: "修订161" }]);
    const read = async () => (await other.get<MessagePage>(list)).body.messages;
    assert.equal((await read())[1]?.reference?.text, "修订161");
    assert.equal((await web.delete(item)).status, 200);
    assert.equal((await web.patch(item, { text: "恢复" })).status, 404);
    const rows = await read();
    assert.equal(rows.length, 2);
    assert.equal(rows[0]?.id, sent.id);
    assert.equal(rows[0]?.recalled, true);
    assert.deepEqual(rows[0]?.parts, []);
    assert.equal(rows[1]?.reference?.text, "已撤回");
    assert.deepEqual(typesOf(events), ["message.updated", "message.updated"]);
    const search = await other.get<{ items: unknown[] }>(
      `/api/chats/search?q=修订161&chatId=${chat.id}`,
    );
    assert.deepEqual(search.body.items, []);
  });

  test("分页：从早到晚，before 往上翻，同一时刻的消息顺序稳定", async () => {
    const chat = (await web.post<Chat>("/api/chats", { name: "分页" })).body;
    assert.deepEqual(await page(chat.id), { messages: [], hasMore: false });
    // 五条消息，中间三条是同一个时刻。
    const when = [1000, 2000, 2000, 2000, 3000];
    const ids = ["m-a", "m-d", "m-b", "m-c", "m-e"];
    await t.db.insert(messages).values(
      ids.map((id, i) => ({
        id,
        channelId: chat.id,
        authorKind: "member" as const,
        authorId: "u",
        parts: [{ kind: "text" as const, text: id }],
        createdAt: new Date(Date.UTC(2026, 0, 1) + when[i]!),
      })),
    );
    const all = await page(chat.id);
    assert.deepEqual([idsOf(all), all.hasMore], [["m-a", "m-b", "m-c", "m-d", "m-e"], false]);

    const newest = await page(chat.id, "?limit=2");
    assert.deepEqual([idsOf(newest), newest.hasMore], [["m-d", "m-e"], true]);
    const middle = await page(chat.id, "?limit=2&before=m-d");
    assert.deepEqual([idsOf(middle), middle.hasMore], [["m-b", "m-c"], true]);
    const oldest = await page(chat.id, "?limit=2&before=m-b");
    assert.deepEqual([idsOf(oldest), oldest.hasMore], [["m-a"], false]);
    const exact = await page(chat.id, "?limit=3&before=m-d");
    assert.deepEqual([idsOf(exact), exact.hasMore], [["m-a", "m-b", "m-c"], false]);

    for (const query of ["?limit=0", "?limit=201", "?limit=abc", "?limit=1.5", "?limit="]) {
      const res = await web.get(`/api/chats/${chat.id}/messages${query}`);
      assert.deepEqual(
        [res.status, res.body],
        [400, { error: "limit 要是 1 到 200 之间的整数" }, query].slice(0, 2),
      );
    }
    assert.equal((await web.get(`/api/chats/${chat.id}/messages?limit=200`)).status, 200);
    // before 要是这个对话里的消息。
    const foreign = (await page(group.id)).messages[0]!.id;
    for (const before of [foreign, "nope"]) {
      const res = await web.get(`/api/chats/${chat.id}/messages?before=${before}`);
      assert.deepEqual([res.status, res.body], [400, { error: "before 不是这个对话里的消息" }]);
    }
  });

  test("例行任务用的入口：以例行任务为作者发指令，所属的 Bot 用新的会话、不算插话，带触发标记和交接", async () => {
    // 主机正在这个群聊里执行成员交给它的任务。
    await send(group.id, "@团队助手 看一下日志");
    const busy = lastJob(host);
    events.length = 0;
    ended.length = 0;

    const fired = await deps.runs.dispatch({
      chatId: group.id,
      author: { kind: "routine", id: "r1", botId: hostBot.id, name: "每日巡检", via: "schedule" },
      text: "查磁盘和昨晚的备份，叫上 @备份助手",
      fireId: "fire-1",
      sessionId: "fresh-session-1",
      steer: false,
      handoff: "这条例行任务上一次运行的结果：磁盘 40%，备份正常。",
    });
    assert.ok(fired);
    assert.deepEqual(
      [fired.message.fireId, fired.message.author, texts(fired.message.parts)],
      [
        "fire-1",
        { kind: "routine", id: "r1", botId: hostBot.id, name: "每日巡检", via: "schedule" },
        ["查磁盘和昨晚的备份，叫上 @备份助手"],
      ],
    );
    assert.deepEqual(
      fired.woken.map((w) => [w.botId, w.outcome]),
      [
        [hostBot.id, "started"],
        [backup.id, "started"],
      ],
    );

    // 所属的 Bot：没 @ 也唤醒，新的会话，带交接和对话里最近的消息；它正在这里执行的那个任务没有收到插话。
    const own = lastJob(host);
    assert.notEqual(own.jobId, busy.jobId);
    assert.equal(own.sessionId, "fresh-session-1");
    assert.ok(!host.sent.some((m) => m.type === "steer"));
    assert.match(
      own.prompt,
      /^【交接】\n这条例行任务上一次运行的结果：磁盘 40%，备份正常。\n\n【背景】这是你在群聊「巡检」里的一段新的上下文。下面是这里最近的 20 条消息。/,
    );
    // 它自己之前在这个群聊里的回复也在背景里：那些不在这段新的上下文里。
    assert.match(
      own.prompt,
      /你自己（在另一段上下文里的回复，比如例行任务触发的那次）（.+）：\n在。\n/,
    );
    assert.match(
      own.prompt,
      /\n\n【这次的消息】你的例行任务「每日巡检」在群聊「巡检」里触发了（.+），按下面的指令执行：\n\n查磁盘和昨晚的备份，叫上 @备份助手$/,
    );
    // 指令里 @ 到的 Bot 和被成员 @ 时一样：接着它在这个群聊里的上下文，没有交接；写明是谁的例行任务、只做要它做的那部分。
    const mentioned = lastJob(fileServer);
    assert.equal(mentioned.sessionId, group.id);
    assert.ok(!mentioned.prompt.includes("【交接】"));
    assert.match(
      mentioned.prompt,
      /\n\n【这次的消息】Bot 团队助手 的例行任务「每日巡检」在群聊「巡检」里触发了（.+）。下面的指令是写给它的，里面 @ 了你：只做指令里要你做的那部分/,
    );

    // 这次触发的指令、两条回复、两个任务都带着同一个触发标记。
    const [instruction, ownReply, mentionedReply] = (await page(group.id)).messages.slice(-3);
    assert.deepEqual(
      [instruction!.fireId, ownReply!.fireId, mentionedReply!.fireId],
      ["fire-1", "fire-1", "fire-1"],
    );
    assert.equal((await runRow(own.jobId))!.fireId, "fire-1");
    assert.equal((await runRow(own.jobId))!.sessionId, "fresh-session-1");

    onHost.say(own.jobId, "磁盘 41%。");
    onFileServer.done(mentioned.jobId, "failed", { error: "模型超时" });
    onHost.say(busy.jobId, "日志没有异常。");
    await deps.runs.settled();
    assert.deepEqual(
      ended.map((run) => [run.id, run.fireId, run.status]),
      [
        [own.jobId, "fire-1", "succeeded"],
        [mentioned.jobId, "fire-1", "failed"],
        [busy.jobId, undefined, "succeeded"],
      ],
    );
    assert.deepEqual((await messageRow(mentionedReply!.id))!.parts, [
      { kind: "notice", text: "任务失败：模型超时" },
    ]);

    // 之后主机在群聊里被成员唤醒：例行任务那次的结果作为背景带上（PRD R-5），接的还是群聊这段上下文。
    await send(group.id, "@团队助手 巡检结果怎么样");
    const later = lastJob(host);
    assert.equal(later.sessionId, group.id);
    assert.match(
      later.prompt,
      /你自己（在另一段上下文里的回复，比如例行任务触发的那次）（.+）：\n磁盘 41%。\n/,
    );
    assert.match(later.prompt, /Bot 备份助手（.+）：\n（任务失败：模型超时）\n/);
    assert.match(
      later.prompt,
      /你的例行任务「每日巡检」（.+）：\n查磁盘和昨晚的备份，叫上 @备份助手\n/,
    );
    assert.ok(!later.prompt.includes("日志没有异常。"));
    onHost.say(later.jobId, "磁盘 41%，备份助手那边失败了。");
    await deps.runs.settled();

    // 对话不存在时什么都不做。
    assert.equal(
      await deps.runs.dispatch({ chatId: "nope", author: { kind: "member", id: "u" }, text: "x" }),
      undefined,
    );
  });

  test("Bot 被删：执行中的任务先停掉，群聊里它说过的话留着；之后才到的 done 只回 ack", async () => {
    await send(group.id, "@db-01 查一下慢查询");
    const job = lastJob(fileServer);
    const reply = await latest(group.id);
    onFileServer.event(job.jobId, { kind: "text", text: "正在查。" });
    onFileServer.event(job.jobId, {
      kind: "tool_start",
      id: "t1",
      name: "bash",
      args: { command: "mysql" },
    });

    events.length = 0;
    ended.length = 0;
    assert.deepEqual((await web.delete(`/api/bots/${db01.id}`)).body, { ok: true });
    assert.deepEqual(fileServer.sent.at(-1), { type: "abort", jobId: job.jobId });
    assert.equal(events.find((e) => e.type === "run")?.run.status, "cancelled");
    assert.equal(await runRow(job.jobId), undefined);
    const kept = (await page(group.id)).messages.find((m) => m.id === reply.id)!;
    assert.deepEqual(kept.parts, [
      { kind: "text", text: "正在查。" },
      { kind: "tool", id: "t1", tool: "bash", target: "mysql", state: "error" },
    ]);
    assert.ok(!("run" in kept));
    assert.deepEqual(
      ended.map((run) => [run.id, run.status]),
      [[job.jobId, "cancelled"]],
    );

    events.length = 0;
    onFileServer.event(job.jobId, { kind: "text", text: "查完了。" });
    onFileServer.done(job.jobId, "succeeded", { memory: "不该保存" });
    assert.deepEqual(fileServer.sent.at(-1), { type: "ack", jobId: job.jobId });
    await deps.runs.settled();
    await deps.persist.settled();
    assert.deepEqual(events, []);
    assert.deepEqual(deps.hub.running(), []);
    // 停掉它的任务不算停一个不存在的任务以外的情况：这个任务已经随 Bot 删掉了。
    assert.equal((await web.post(`/api/runs/${job.jobId}/stop`)).status, 404);
  });

  test("任务在库里的行先没了（Bot 被直接删掉）才结束：不报错，内存照样清掉", async () => {
    const extra = (await web.post<Bot>("/api/bots", { machineId: "m2", name: "临时", prompt: "" }))
      .body;
    await send(group.id, "@临时 干点活");
    const job = lastJob(fileServer);
    const reply = await latest(group.id);
    await t.db.delete(bots).where(eq(bots.id, extra.id));

    const logged: unknown[] = [];
    const original = console.error;
    console.error = (...args) => logged.push(args);
    try {
      onFileServer.say(job.jobId, "干完了。");
      await deps.runs.settled();
      await deps.persist.settled();
    } finally {
      console.error = original;
    }
    assert.deepEqual(logged, []);
    assert.deepEqual(deps.hub.running(), []);
    const kept = (await page(group.id)).messages.find((m) => m.id === reply.id)!;
    assert.deepEqual([texts(kept.parts), "run" in kept], [["干完了。"], false]);
  });

  test("移除机器：上面执行中的任务标成失败，原因写进回复", async () => {
    await joinRunner(deps.hub, { machineId: "m3", name: "web-01", host: false });
    await deps.persist.settled();
    await web.post<Bot>("/api/bots", { machineId: "m3", name: "web-01", prompt: "" });
    await send(group.id, "@web-01 看看 nginx");
    const reply = await latest(group.id);
    events.length = 0;
    assert.deepEqual((await web.delete("/api/machines/m3")).body, { ok: true });
    assert.equal(events.find((e) => e.type === "run")?.run.status, "failed");
    const kept = (await page(group.id)).messages.find((m) => m.id === reply.id)!;
    assert.deepEqual(kept.parts, [
      {
        kind: "notice",
        text: `任务失败：${REJECT_REASON.removed}`,
      },
    ]);
    // Bot 不随机器删除（D1），它的任务也留着。
    assert.equal(kept.run?.status, "failed");
  });

  test("server 重启：库里还是 running 的任务标成失败，留着已经存下的回复；那台机器重连时被要求停下", async () => {
    await send(hostBot.chatId, "清理一下临时文件");
    const job = lastJob(host);
    const reply = await latest(hostBot.chatId);
    onHost.event(job.jobId, { kind: "text", text: "开始清理。" });
    onHost.event(job.jobId, {
      kind: "tool_start",
      id: "t1",
      name: "bash",
      args: { command: "rm -rf /tmp/x" },
    });
    onHost.event(job.jobId, { kind: "delta", text: "还没写完的" });
    // 执行中每隔 2 秒把写完的段落存一次库：没写完的文字不存。
    const running = {
      kind: "tool",
      id: "t1",
      tool: "bash",
      target: "rm -rf /tmp/x",
      state: "running",
    };
    await new Promise((resolve) => setTimeout(resolve, 2200));
    await deps.runs.settled();
    assert.deepEqual((await messageRow(reply.id))!.parts, [
      { kind: "text", text: "开始清理。" },
      running,
    ]);

    // 新的进程：内存里什么都没有，库里那一行还是 running。
    const restarted = await testDeps(t.db);
    const web2 = testClient(restarted.http);
    await web2.post("/api/login", boss);
    assert.equal(await restarted.runs.recover(), 1);
    assert.equal(await restarted.runs.recover(), 0);
    const row = (await runRow(job.jobId))!;
    assert.deepEqual([row.status, row.error], ["failed", "server 重启，任务中断"]);
    assert.ok(row.endedAt);
    const after = (
      await web2.get<MessagePage>(`/api/chats/${hostBot.chatId}/messages`)
    ).body.messages.at(-1)!;
    assert.deepEqual(after.parts, [
      { kind: "text", text: "开始清理。" },
      { ...running, state: "error" },
      { kind: "notice", text: "任务失败：server 重启，任务中断" },
    ]);
    assert.equal(after.run?.status, "failed");
    const everything = await t.db.select().from(runs).where(eq(runs.status, "running"));
    assert.deepEqual(everything, []);

    // 主机的 runner 重连，还带着那个任务：让它停下，它补发的 done 只回 ack，库里不变。
    const again = await joinRunner(restarted.hub, { running: [job.jobId] });
    assert.deepEqual(again.sent, [
      { type: "welcome", acked: { [job.jobId]: 0 } },
      { type: "abort", jobId: job.jobId },
    ]);
    again.receive({ type: "done", jobId: job.jobId, seq: 9, status: "cancelled" });
    assert.deepEqual(again.sent.at(-1), { type: "ack", jobId: job.jobId });
    await restarted.runs.settled();
    await restarted.persist.settled();
    assert.equal((await runRow(job.jobId))!.status, "failed");
    // 重启后的 server 上，这个 Bot 可以接着在同一个对话里被唤醒。
    await web2.post(`/api/chats/${hostBot.chatId}/messages`, { text: "刚才清理到哪了" });
    const next = lastJob(again as FakeSocket);
    assert.equal(next.sessionId, hostBot.chatId);
    assert.match(next.prompt, /^【这次的消息】/);
    again.receive({ type: "done", jobId: next.jobId, seq: 1, status: "succeeded" });
    await restarted.runs.settled();
  });

  test("库里是 running、内存里没有的任务（结束时没写成库）：点停止时直接标成已停止", async () => {
    const [stuck] = await t.db
      .insert(runs)
      .values({ channelId: hostBot.chatId, sessionId: hostBot.chatId, botId: hostBot.id })
      .returning();
    const [reply] = await t.db
      .insert(messages)
      .values({
        channelId: hostBot.chatId,
        authorKind: "bot",
        authorId: hostBot.id,
        runId: stuck!.id,
      })
      .returning();
    events.length = 0;
    assert.deepEqual((await web.post(`/api/runs/${stuck!.id}/stop`)).body, { ok: true });
    const row = (await runRow(stuck!.id))!;
    assert.equal(row.status, "cancelled");
    assert.deepEqual(events, [
      {
        type: "run",
        chatId: hostBot.chatId,
        messageId: reply!.id,
        botId: hostBot.id,
        run: {
          id: stuck!.id,
          status: "cancelled",
          startedAt: row.startedAt.getTime(),
          endedAt: row.endedAt!.getTime(),
        },
      },
    ]);
  });
});

describe("分支讨论", { skip: skipWithoutDatabase }, () => {
  const t = useTestDatabase();
  test("同一原消息的多个分支分别派发、写回和收起，删除群聊一并清理", async () => {
    const deps = await testDeps(t.db);
    const web = testClient(deps.http);
    const runner = await joinRunner(deps.hub);
    await deps.persist.settled();
    await web.post("/api/setup", boss);
    await web.patch("/api/settings", { defaultModel: "faux/m" });
    const group = (await web.post<Chat>("/api/chats", { name: "发布" })).body;
    const send = async (id: string, text: string) =>
      (await web.post<Message>(`/api/chats/${id}/messages`, { text })).body;
    const page = async (id: string) =>
      (await web.get<MessagePage>(`/api/chats/${id}/messages`)).body.messages;
    const root = await send(group.id, "周五发布");
    const path = `/api/chats/${group.id}/branches`;
    const open = async (name: string) =>
      (await web.post<Branch>(path, { messageId: root.id, name })).body;
    const a = await open("时间");
    const b = await open("公告");
    assert.equal(a.root.text, "周五发布");
    assert.equal(
      (await web.get<Chat[]>("/api/chats")).body.some((c) => c.id === a.id),
      false,
    );
    const reply = await send(a.id, "@老板 上午十点");
    assert.equal(jobsSent(runner).length, 0);
    assert.equal((await page(group.id)).length, 1);
    assert.deepEqual(await page(b.id), []);
    assert.equal(
      (await web.post(`/api/chats/${b.id}/branches`, { messageId: root.id, name: "错误" })).status,
      400,
    );
    await send(a.id, "@团队助手 核对时间");
    const job = lastJob(runner);
    assert.equal(job.sessionId, a.id);
    assert.match(job.prompt, /周五发布/);
    speaker(() => runner).say(job.jobId, "可以发布");
    await deps.runs.settled();
    const list = async () => (await web.get<Branch[]>(path)).body;
    const branches = await list();
    assert.equal(branches.length, 2);
    assert.equal(branches[0]?.preview, "可以发布");
    const write = async (id: string) =>
      web.post<Message>(`/api/branches/${id}/conclusion`, { messageId: reply.id });
    assert.equal((await write(b.id)).status, 400);
    const result = (await write(a.id)).body;
    assert.equal(result.reference?.id, root.id);
    assert.equal(result.chatId, group.id);
    assert.equal(result.reference?.branchId, a.id);
    assert.match(texts(result.parts)[0]!, /时间.*[\s\S]*上午十点/);
    assert.equal(jobsSent(runner).length, 1);
    for (const resolved of [true, false]) {
      await web.patch(`/api/branches/${a.id}`, { resolved });
      assert.equal((await list())[0]?.resolved, resolved);
      if (resolved)
        assert.equal((await web.post(`/api/chats/${a.id}/messages`, { text: "继续" })).status, 409);
    }
    assert.equal(
      (await web.get<{ messages: number }>(`/api/chats/${group.id}/impact`)).body.messages,
      5,
    );
    await web.delete(`/api/chats/${group.id}`);
    assert.equal((await web.get(`/api/chats/${a.id}/messages`)).status, 404);
  });
});

describe("消息回应", { skip: skipWithoutDatabase }, () => {
  const t = useTestDatabase();
  test("两人并发回应、重发和取消只改变各自的回应", async () => {
    const deps = await testDeps(t.db);
    const a = testClient(deps.http),
      b = testClient(deps.http);
    await a.post("/api/setup", boss);
    const invite = await a.post<{ token: string }>("/api/invites");
    await b.post("/api/invites/" + invite.body.token + "/accept", {
      ...boss,
      name: "小周",
      email: "zhou@example.org",
    });
    const group = (await a.post<Chat>("/api/chats", { name: "交接" })).body;
    const url = "/api/chats/" + group.id + "/messages";
    const m = (await a.post<Message>(url, { text: "请确认" })).body;
    const path = "/api/messages/" + m.id + "/reaction";
    const seen = { kind: "seen", active: true };
    const before = (await b.get<Chat[]>("/api/chats")).body;
    const events: ServerEvent[] = [];
    const socket = new FakeSocket();
    deps.events.attach(socket.asWebSocket(), { sessionId: "a", member: { ...boss, id: "a" } });
    socket.send = (text) => void events.push(JSON.parse(text));
    assert.equal((await testClient(deps.http).post(path, seen)).status, 401);
    assert.equal((await a.post(path, { ...seen, kind: "unknown" })).status, 400);
    assert.equal((await a.post(path, { ...seen, memberId: "other" })).status, 400);
    assert.equal((await a.post("/api/messages/missing/reaction", seen)).status, 404);
    for (const response of await Promise.all([
      a.post(path, seen),
      b.post(path, seen),
      a.post(path, seen),
    ]))
      assert.equal(response.status, 200);
    const read = async () => (await b.get<MessagePage>(url)).body.messages;
    const rows = await read();
    assert.equal(rows.length, 1);
    assert.equal(rows[0]?.reactions?.length, 2);
    assert.equal(new Set(rows[0]?.reactions?.map((r) => r.memberId)).size, 2);
    await a.post(path, { kind: "done", active: true });
    await a.post(path, { ...seen, active: false });
    await a.post(path, { ...seen, active: false });
    assert.deepEqual((await read())[0]?.reactions?.map((r) => r.kind).toSorted(), ["done", "seen"]);
    assert.deepEqual(
      events.map((e) => e.type === "reaction" && [e.messageId, e.kind, e.active]),
      [
        [m.id, "seen", true],
        [m.id, "seen", true],
        [m.id, "done", true],
        [m.id, "seen", false],
      ],
    );
    assert.deepEqual((await b.get<Chat[]>("/api/chats")).body, before);
  });
});
