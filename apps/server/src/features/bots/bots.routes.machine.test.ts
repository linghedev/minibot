import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { describe, test } from "node:test";
import type { Bot, Chat, FileRef, Message, MessagePage, ServerEvent } from "@minibot/protocol/api";
import { eq } from "drizzle-orm";
import { bots, runs, settings } from "#core/db/schema/index.ts";
import { joinRunner, FakeSocket } from "#testing/runner.ts";
import { skipWithoutDatabase, useTestDatabase } from "#testing/database.ts";
import { testClient } from "#testing/client.ts";
import { testDeps, type TestDeps } from "#testing/app.ts";

const boss = { name: "小王", email: "boss@example.com", password: "correct horse" };

const jobsSent = (ws: FakeSocket) => ws.sent.filter((m) => m.type === "job");
const lastJob = (ws: FakeSocket) => jobsSent(ws).at(-1);

// 假扮 runner 的一头：按任务记着发到第几条事件。
function speaker(ws: () => FakeSocket) {
  const seqs = new Map<string, number>();
  const next = (jobId: string) => {
    seqs.set(jobId, (seqs.get(jobId) ?? 0) + 1);
    return seqs.get(jobId)!;
  };
  return {
    say(jobId: string, text: string, extra: Record<string, unknown> = {}) {
      ws().receive({ type: "event", jobId, seq: next(jobId), event: { kind: "text", text } });
      ws().receive({ type: "done", jobId, seq: next(jobId), status: "succeeded", ...extra });
    },
    done: (jobId: string, status: string, extra: Record<string, unknown> = {}) =>
      ws().receive({ type: "done", jobId, seq: next(jobId), status, ...extra }),
  };
}

// 这一组测试按顺序进行：主机 m1（自动建的「主机」Bot）和 backup-01（m2）。
describe("Bot 和机器（D1）", { skip: skipWithoutDatabase }, () => {
  const t = useTestDatabase();
  let deps: TestDeps;
  let web: ReturnType<typeof testClient>;
  let host: FakeSocket;
  let backup: FakeSocket;
  let helper: Bot;
  let idle: Bot;
  let group: Chat;
  const events: ServerEvent[] = [];
  const onHost = speaker(() => host);
  const onBackup = speaker(() => backup);

  const send = (chatId: string, text: string) =>
    web.post<Message>(`/api/chats/${chatId}/messages`, { text });
  const page = async (chatId: string) =>
    (await web.get<MessagePage>(`/api/chats/${chatId}/messages`)).body.messages;
  const latest = async (chatId: string) => (await page(chatId)).at(-1)!;
  const move = (id: string, machineId: string | null, extra: Record<string, unknown> = {}) =>
    web.patch<Bot>(`/api/bots/${id}`, { machineId, ...extra });
  const settle = async () => {
    await deps.runs.settled();
    await deps.persist.settled();
  };

  test("准备：两台机器、一个账号、默认模型", async () => {
    deps = await testDeps(t.db);
    const browser = new FakeSocket();
    deps.events.attach(browser.asWebSocket(), { sessionId: "s", member: { ...boss, id: "u" } });
    browser.send = (text) => void events.push(JSON.parse(text));
    web = testClient(deps.http);
    host = await joinRunner(deps.hub);
    backup = await joinRunner(deps.hub, { machineId: "m2", name: "backup-01", host: false });
    await deps.persist.settled();
    await web.post("/api/setup", boss);
    await t.db.update(settings).set({ defaultModel: "faux/m" });
  });

  test("新建省略机器时分配主机；旧请求中的空值和不存在的机器报错", async () => {
    const res = await web.post<Bot>("/api/bots", { name: "备份助手" });
    assert.equal(res.status, 200);
    assert.equal(res.body.prompt, "");
    assert.equal(res.body.thinking, "high");
    idle = res.body;
    assert.equal(idle.machineId, "m1");
    assert.deepEqual(idle.workspace, { id: idle.id, status: "ready" });
    // 后续使用旧版「先不安排」升级后的状态，验证成员明确启用的流程。
    await t.db
      .update(bots)
      .set({ machineId: null, workspaceAssignment: "pending" })
      .where(eq(bots.id, idle.id));
    const missing = await web.post("/api/bots", { name: "x", prompt: "", machineId: "nope" });
    assert.deepEqual(
      [missing.status, missing.body],
      [404, { error: "这个工作环境不存在，请刷新后重试" }],
    );
    const empty = await web.post("/api/bots", { name: "x", prompt: "", machineId: "" });
    assert.equal(empty.status, 400);
    helper = (await web.post<Bot>("/api/bots", { name: "助手", prompt: "", machineId: "m1" })).body;
    assert.equal(helper.machineId, "m1");
    group = (await web.post<Chat>("/api/chats", { name: "巡检" })).body;
  });

  test("旧 Bot 待启用时保留草稿；群聊里的其他 Bot 照常执行", async () => {
    const pending = await send(idle.chatId, "你好");
    assert.deepEqual(
      [pending.status, pending.body],
      [409, { error: "这个 Bot 的工作环境待启用，请在高级设置中确认工作环境" }],
    );
    assert.deepEqual(await page(idle.chatId), []);

    const before = jobsSent(host).length;
    await send(group.id, "@备份助手 @助手 看一下磁盘");
    const replies = (await page(group.id)).slice(-2);
    assert.equal(replies[0]!.parts[0]!.kind, "notice");
    assert.equal(replies[0]!.run, undefined);
    assert.ok(replies[1]!.run);
    assert.equal(jobsSent(host).length, before + 1);
    onHost.say(lastJob(host).jobId, "磁盘 40%。");
    await settle();
  });

  test("换机器的请求体校验；不存在的 Bot、机器 404；换到现在这台不算换", async () => {
    const bad = await web.patch(`/api/bots/${idle.id}`, { machineId: 42 });
    assert.equal(bad.status, 400);
    assert.equal((await move("nope", "m1")).status, 404);
    const missing = await move(idle.id, "gone");
    assert.deepEqual(
      [missing.status, missing.body],
      [404, { error: "这个工作环境不存在，请刷新后重试" }],
    );
    const count = (await page(helper.chatId)).length;
    events.length = 0;
    const same = await move(helper.id, "m1");
    assert.equal(same.status, 200);
    assert.equal((await page(helper.chatId)).length, count);
    assert.ok(!events.some((e) => e.type === "message"));
  });

  test("安排到主机：对话里多一行事件，发 message 和 changed: bots；之后的任务带着 server 上的记忆", async () => {
    events.length = 0;
    const res = await move(idle.id, "m1");
    assert.equal(res.body.machineId, "m1");
    const line = await latest(idle.chatId);
    const me = (await web.get<{ id: string; name: string }[]>("/api/members")).body[0]!;
    assert.deepEqual(line.parts, [{ kind: "machine-changed", memberId: me.id, machine: "主机" }]);
    assert.deepEqual(line.author, { kind: "bot", id: idle.id });
    assert.ok(events.some((e) => e.type === "changed" && e.resource === "bots"));
    assert.ok(events.some((e) => e.type === "message" && e.message.id === line.id));

    await t.db.update(bots).set({ memory: "- 备份在 /opt/backup" }).where(eq(bots.id, idle.id));
    await send(idle.chatId, "记一下：周五不发版");
    const job = lastJob(host);
    assert.equal(job.botMemory, "- 备份在 /opt/backup");
    // 第一次在主机上被唤醒：换机器的那一行作为新上下文的背景。
    assert.match(job.prompt, /^【背景】这是你在你自己的对话里的一段新的上下文。/);
    assert.match(job.prompt, /server 的记录（.+）：\n（成员 小王把工作环境换到了「主机」。/);
    assert.doesNotMatch(job.prompt, /你好/);
    assert.doesNotMatch(job.prompt, /工作环境待启用/);
    // 执行中不能换，别的字段也不改。
    const busy = await move(idle.id, "m2", { name: "改个名" });
    assert.deepEqual(
      [busy.status, busy.body],
      [409, { error: "它正在执行任务，请等任务结束后再更换工作环境" }],
    );
    // 只改别的字段不受影响。
    assert.equal((await web.patch(`/api/bots/${idle.id}`, { prompt: "管备份" })).status, 200);
    events.length = 0;
    onHost.say(job.jobId, "记下了。", { memory: "- 备份在 /opt/backup\n- 周五不发版" });
    await settle();
    const [row] = await t.db.select().from(bots).where(eq(bots.id, idle.id));
    assert.equal(row!.memory, "- 备份在 /opt/backup\n- 周五不发版");
    assert.ok(row!.memoryUpdatedAt);
    assert.equal(row!.name, "备份助手");
    assert.ok(events.some((e) => e.type === "changed" && e.resource === "bots"));
  });

  test("换到 backup-01：新机器上按一段新的上下文，带上自己在主机上的回复；记忆跟过去", async () => {
    assert.equal((await move(idle.id, "m2")).body.machineId, "m2");
    await send(idle.chatId, "刚才记了什么");
    const job = lastJob(backup);
    assert.equal(job.botMemory, "- 备份在 /opt/backup\n- 周五不发版");
    assert.match(job.prompt, /^【背景】这是你在你自己的对话里的一段新的上下文。/);
    assert.match(job.prompt, /你自己（在另一台机器上的回复）（.+）：\n记下了。/);
    assert.match(job.prompt, /把工作环境换到了「backup-01」/);
    assert.match(job.prompt, /成员 小王（.+）：\n记一下：周五不发版/);
    onBackup.say(job.jobId, "记的是周五不发版。");
    await settle();

    // 在 backup-01 上再发一条：接着这台机器上的那段上下文，不重复。
    await send(idle.chatId, "好");
    assert.match(lastJob(backup).prompt, /^【这次的消息】/);
    onBackup.say(lastJob(backup).jobId, "嗯。");
    await settle();
  });

  test("换回主机：接着主机上原来的会话，中间在别处发生的都带上", async () => {
    await move(idle.id, "m1");
    await send(idle.chatId, "回来了");
    const job = lastJob(host);
    assert.match(job.prompt, /^【背景】你上次在你自己的对话里发言之后/);
    assert.match(job.prompt, /把工作环境换到了「backup-01」/);
    assert.match(job.prompt, /你自己（在另一台机器上的回复）（.+）：\n记的是周五不发版。/);
    assert.match(job.prompt, /你自己（在另一台机器上的回复）（.+）：\n嗯。/);
    assert.match(job.prompt, /成员 小王（.+）：\n刚才记了什么/);
    assert.doesNotMatch(job.prompt, /周五不发版\n\n成员 小王（.+）：\n记一下/);
    onHost.say(job.jobId, "好的。");
    await settle();
  });

  test("任务结束后才到的 done（server 已经不认识这个任务）带回的记忆照样存下", async () => {
    await send(idle.chatId, "再记一条");
    const job = lastJob(host);
    deps.hub.stopJobs([job.jobId]);
    await settle();
    onHost.done(job.jobId, "cancelled", { memory: "- 周五不发版\n- 周六值班" });
    await settle();
    const [row] = await t.db.select().from(bots).where(eq(bots.id, idle.id));
    assert.equal(row!.memory, "- 周五不发版\n- 周六值班");
    // 不认识的任务、已经没有的任务不出错。
    onHost.done("nope", "succeeded", { memory: "x" });
    await settle();
  });

  test("旧版取消安排请求需要刷新，保留当前工作环境和对话", async () => {
    const before = await page(idle.chatId);
    const res = await move(idle.id, null);
    assert.deepEqual(
      [res.status, res.body],
      [400, { error: "请指定已授权的工作环境 ID，或刷新页面后重试" }],
    );
    assert.deepEqual(await page(idle.chatId), before);
    const assigned = (await web.get<Bot[]>("/api/bots")).body.find((bot) => bot.id === idle.id);
    assert.deepEqual(assigned?.workspace, { id: idle.id, status: "ready" });
    assert.equal(assigned?.machineId, "m1");
  });

  test("移除 backup-01：执行中的任务失败，上面的 Bot 变成没有机器，对话和记忆都在；runs 的机器置空", async () => {
    await move(idle.id, "m2");
    await send(idle.chatId, "看一下");
    const job = lastJob(backup);
    const removed = await web.delete("/api/machines/m2");
    assert.equal(removed.status, 200);
    await settle();
    const [row] = await t.db.select().from(bots).where(eq(bots.id, idle.id));
    assert.equal(row!.machineId, null);
    assert.equal(row!.memory, "- 周五不发版\n- 周六值班");
    const status = (await web.get<Bot[]>("/api/bots")).body.find(
      (bot) => bot.id === idle.id,
    )?.workspace;
    assert.deepEqual(status, { id: idle.id, status: "confirm" });
    const [run] = await t.db.select().from(runs).where(eq(runs.id, job.jobId));
    assert.equal(run!.status, "failed");
    assert.equal(run!.machineId, null);
    assert.ok((await page(idle.chatId)).length > 5);
    // 主机不能移除。
    assert.equal((await web.delete("/api/machines/m1")).status, 409);
    // 再安排到主机：主机上有这个会话，接着用，中间在 backup-01 上的回复作为背景带上。
    await move(idle.id, "m1");
    await send(idle.chatId, "继续");
    assert.match(lastJob(host).prompt, /^【背景】你上次在你自己的对话里发言之后/);
    onHost.say(lastJob(host).jobId, "好。");
    await settle();
  });

  test("工作环境离线时保留引用和待发送附件，原环境恢复后只派发一次", async () => {
    const other = await joinRunner(deps.hub, { machineId: "other-online", host: false });
    const login = await web.post("/api/login", boss);
    const cookie = login.setCookie[0]!.split(";")[0]!;
    const upload = await deps.http.request("/api/uploads", {
      method: "POST",
      headers: { cookie, "x-file-name": "sales.txt", "content-type": "text/plain" },
      body: "收入：19",
    });
    assert.equal(upload.status, 200);
    const file = (await upload.json()) as FileRef;
    const before = await page(idle.chatId);
    const path = `/api/chats/${idle.chatId}/messages`;
    const body = {
      text: "接着看附件",
      replyTo: before.at(-1)!.id,
      attachments: [file.id],
      clientMessageId: randomUUID(),
    };
    host.close();
    const waiting = await web.post<Bot>("/api/bots", { name: "等候主机" });
    assert.equal(waiting.status, 200);
    assert.equal(waiting.body.machineId, "m1");
    assert.equal(waiting.body.workspace?.status, "offline");
    assert.equal((await move(waiting.body.id, "m1", { prompt: "离线时可改职责" })).status, 200);
    const offline = await web.post(path, body);
    assert.deepEqual(
      [offline.status, offline.body],
      [409, { error: "工作环境已离线，请等它恢复后重试" }],
    );
    assert.deepEqual(await page(idle.chatId), before);
    assert.deepEqual(jobsSent(other), []);

    host = await joinRunner(deps.hub);
    assert.deepEqual(jobsSent(host), []);
    const retried = await web.post<Message>(path, body);
    assert.equal(retried.status, 200);
    assert.equal(retried.body.reference?.id, body.replyTo);
    assert.equal(retried.body.attachments?.[0]?.id, file.id);
    assert.equal((await web.post<Message>(path, body)).body.id, retried.body.id);
    assert.equal(jobsSent(host).length, 1);
    assert.deepEqual(jobsSent(other), []);
    onHost.say(lastJob(host).jobId, "已读取。");
    await settle();
  });
});

describe("工作环境重连后的记忆补报", { skip: skipWithoutDatabase }, () => {
  const t = useTestDatabase();

  test("重启后只接纳仍属同一次分配、主本没有更新的补报", async () => {
    let app = await testDeps(t.db);
    const web = testClient({ request: (path, init) => app.http.request(path, init) });
    const original = await joinRunner(app.hub);
    await app.persist.settled();
    assert.equal((await web.post("/api/setup", boss)).status, 200);
    await t.db.update(settings).set({ defaultModel: "faux/m" });
    async function dispatch(bot: Bot, runner: FakeSocket) {
      const before = jobsSent(runner).length;
      const sent = await web.post(`/api/chats/${bot.chatId}/messages`, { text: "核对记忆" });
      assert.equal(sent.status, 200);
      assert.equal(jobsSent(runner).length, before + 1);
      return lastJob(runner);
    }
    async function interrupted(name: string) {
      const bot = (await web.post<Bot>("/api/bots", { name })).body;
      const { jobId } = await dispatch(bot, original);
      return { bot, jobId: String(jobId) };
    }
    const moved = await interrupted("更换环境");
    const returned = await interrupted("换回原处");
    const newer = await interrupted("已有新版");
    const valid = await interrupted("没有冲突");
    const pending = [moved, returned, newer, valid];
    await app.runs.settled();
    app = await testDeps(t.db);
    assert.equal(await app.runs.recover(), pending.length);
    const remote = await joinRunner(app.hub, { machineId: "remote", host: false });
    async function move(bot: Bot, machineId: string) {
      const result = await web.patch<Bot>(`/api/bots/${bot.id}`, { machineId });
      assert.equal(result.status, 200);
      assert.equal(result.body.machineId, machineId);
    }
    await move(moved.bot, "remote");
    await move(returned.bot, "remote");
    async function complete(bot: Bot, runner: FakeSocket, memory?: string) {
      const job = await dispatch(bot, runner);
      speaker(() => runner).say(job.jobId, "完成", { memory });
      await app.runs.settled();
      await app.persist.settled();
      return job.botMemory;
    }
    await complete(moved.bot, remote, "新环境的主本");
    const recovering = pending.map(({ jobId }) => ({ jobId, seq: 1, done: true }));
    const host = await joinRunner(app.hub, { recovering });
    assert.deepEqual(
      host.sent[0].recovery.late,
      pending.map(({ jobId }) => jobId),
    );
    await move(returned.bot, "m1");
    await complete(newer.bot, host, "同一环境的新版");
    await complete(valid.bot, host);
    const before = (await web.get<Bot[]>("/api/bots")).body;
    for (const { jobId } of pending) {
      speaker(() => host).done(jobId, "succeeded", { memory: "断线时的记忆" });
      assert.deepEqual(host.sent.at(-1), { type: "ack", jobId });
    }
    await app.persist.settled();
    const after = (await web.get<Bot[]>("/api/bots")).body;
    for (const { bot } of [moved, returned, newer]) {
      assert.deepEqual(
        after.find((b) => b.id === bot.id),
        before.find((b) => b.id === bot.id),
      );
    }
    assert.equal(await complete(moved.bot, remote), "新环境的主本");
    assert.equal(await complete(returned.bot, host), "");
    assert.equal(await complete(newer.bot, host), "同一环境的新版");
    assert.equal(await complete(valid.bot, host), "断线时的记忆");
  });
});
