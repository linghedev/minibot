import assert from "node:assert/strict";
import { describe, test } from "node:test";
import type { Bot, Chat, Message, MessagePage, ServerEvent } from "@minibot/protocol/api";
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

  test("新建：不写机器就是「先不安排」；写了不存在的机器 404；机器写成空串 400", async () => {
    const res = await web.post<Bot>("/api/bots", { name: "备份助手", prompt: "" });
    assert.equal(res.status, 200);
    idle = res.body;
    assert.equal(idle.machineId, undefined);
    const missing = await web.post("/api/bots", { name: "x", prompt: "", machineId: "nope" });
    assert.deepEqual([missing.status, missing.body], [404, { error: "没有这台机器" }]);
    const empty = await web.post("/api/bots", { name: "x", prompt: "", machineId: "" });
    assert.equal(empty.status, 400);
    helper = (await web.post<Bot>("/api/bots", { name: "助手", prompt: "", machineId: "m1" })).body;
    assert.equal(helper.machineId, "m1");
    group = (await web.post<Chat>("/api/chats", { name: "巡检" })).body;
  });

  test("没有机器的 Bot 被唤醒：在它的对话里和群聊里替它说明，不产生任务；同一条消息 @ 的别的 Bot 照常", async () => {
    await send(idle.chatId, "你好");
    const notice = await latest(idle.chatId);
    assert.deepEqual(notice.author, { kind: "bot", id: idle.id });
    assert.deepEqual(notice.parts, [
      { kind: "notice", text: "还没有安排机器，未执行。请在这个 Bot 的对话里选择机器。" },
    ]);
    assert.equal(notice.run, undefined);

    const before = jobsSent(host).length;
    await send(group.id, "@备份助手 @助手 看一下磁盘");
    const replies = (await page(group.id)).slice(-2);
    assert.equal(replies[0]!.parts[0]!.kind, "notice");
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
    assert.deepEqual([missing.status, missing.body], [404, { error: "没有这台机器" }]);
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
    // 第一次在主机上被唤醒：一段新的上下文，换机器的那一行作为背景带上，之前没执行的提示不带。
    assert.match(job.prompt, /^【背景】这是你在你自己的对话里的一段新的上下文。/);
    assert.match(job.prompt, /server 的记录（.+）：\n（成员 小王把你换到了机器 主机 上。/);
    assert.match(job.prompt, /成员 小王（.+）：\n你好/);
    assert.doesNotMatch(job.prompt, /还没有安排机器/);
    // 执行中不能换，别的字段也不改。
    const busy = await move(idle.id, "m2", { name: "改个名" });
    assert.deepEqual(
      [busy.status, busy.body],
      [409, { error: "它正在执行任务，等它做完或者先停止，再换机器" }],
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
    assert.match(job.prompt, /把你换到了机器 backup-01 上/);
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
    assert.match(job.prompt, /把你换到了机器 backup-01 上/);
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

  test("取消安排：事件行写成取消；之后被唤醒时替它说明", async () => {
    const res = await move(idle.id, null);
    assert.equal(res.body.machineId, undefined);
    const line = await latest(idle.chatId);
    assert.equal(line.parts[0]!.kind, "machine-changed");
    assert.ok(!("machine" in line.parts[0]!));
    await send(idle.chatId, "在吗");
    assert.match((await latest(idle.chatId)).parts[0]!.kind, /notice/);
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
});
