import assert from "node:assert/strict";
import { describe, test } from "node:test";
import type {
  Bot,
  Chat,
  Invite,
  Message,
  ReadState,
  ServerEvent,
  SessionState,
} from "@minibot/protocol/api";
import { eq } from "drizzle-orm";
import { chatReads, messages, users } from "#core/db/schema/index.ts";
import { joinRunner, FakeSocket } from "#testing/runner.ts";
import { skipWithoutDatabase, useTestDatabase } from "#testing/database.ts";
import { testClient } from "#testing/client.ts";
import { testDeps, type TestDeps } from "#testing/app.ts";

const boss = { name: "老板", email: "boss@example.com", password: "correct horse" };
const wang = { name: "小王", email: "wang@example.com", password: "battery staple" };

const reads = (list: ServerEvent[]) => list.filter((e) => e.type === "read");
const memberId = (state: SessionState) => (state.state === "signedIn" ? state.member.id : "");

// 这一组测试按顺序进行，共用一套依赖：老板（A）建账号，邀请小王（B）。主机 m1 上是自动建的「团队助手」Bot，默认模型是 faux/m。
describe("未读和标记已读", { skip: skipWithoutDatabase }, () => {
  const t = useTestDatabase();
  let deps: TestDeps;
  let a: ReturnType<typeof testClient>;
  let b: ReturnType<typeof testClient>;
  let aId: string;
  let bId: string;
  let runner: FakeSocket;
  let bot: Bot;
  let group: Chat;
  // B 的两个浏览器各一条连接，A 一条。
  const bEvents: [ServerEvent[], ServerEvent[]] = [[], []];
  const aEvents: ServerEvent[] = [];

  const chatOf = async (client: typeof a, id: string) =>
    (await client.get<Chat[]>("/api/chats")).body.find((chat) => chat.id === id)!;

  test("没登录 401；对话不存在 404；messageId 不对 400", async () => {
    deps = await testDeps(t.db);
    const api = deps.http;
    a = testClient(api);
    b = testClient(api);
    const anonymous = await a.post("/api/chats/x/read", { messageId: "m" });
    assert.deepEqual([anonymous.status, anonymous.body], [401, { error: "请先登录" }]);
    runner = await joinRunner(deps.hub);
    await deps.persist.settled();
    aId = memberId((await a.post<SessionState>("/api/setup", boss)).body);
    await a.patch("/api/settings", { defaultModel: "faux/m" });
    const invite = (await a.post<Invite>("/api/invites")).body;
    bId = memberId((await b.post<SessionState>(`/api/invites/${invite.token}/accept`, wang)).body);
    [bot] = (await a.get<Bot[]>("/api/bots")).body as [Bot];
    group = (await a.post<Chat>("/api/chats", { name: "值班" })).body;
    assert.deepEqual(group, { id: group.id, kind: "group", name: "值班", unread: false });

    for (const [i, list] of bEvents.entries()) {
      const page = new FakeSocket();
      deps.events.attach(page.asWebSocket(), {
        sessionId: `b${i}`,
        member: { ...wang, id: bId },
      });
      page.send = (text) => void list.push(JSON.parse(text));
    }
    const page = new FakeSocket();
    deps.events.attach(page.asWebSocket(), { sessionId: "a", member: { ...boss, id: aId } });
    page.send = (text) => void aEvents.push(JSON.parse(text));

    assert.equal((await b.post("/api/chats/nope/read", { messageId: "m" })).status, 404);
    const missing = await b.post(`/api/chats/${group.id}/read`, {});
    assert.deepEqual(
      [missing.status, missing.body],
      [400, { error: "messageId 要是这个对话里一条消息的 id" }],
    );
    assert.equal((await b.post(`/api/chats/${group.id}/read`, { messageId: "nope" })).status, 400);
  });

  test("没有消息的对话不是未读；A 发消息，B 未读、A 自己读到了这条，只发给 A 的连接", async () => {
    assert.deepEqual(await chatOf(b, group.id), { ...group, unread: false });
    aEvents.length = 0;
    const sent = (await a.post<Message>(`/api/chats/${group.id}/messages`, { text: "大家好" }))
      .body;
    assert.deepEqual((await a.get(`/api/chats/${group.id}/unread`)).body, { count: 0 });
    assert.deepEqual((await b.get(`/api/chats/${group.id}/unread`)).body, {
      count: 1,
      firstId: sent.id,
    });
    const forA = await chatOf(a, group.id);
    assert.equal(forA.unread, false);
    assert.equal(forA.readAt, sent.createdAt);
    const forB = await chatOf(b, group.id);
    assert.equal(forB.unread, true);
    assert.equal(forB.readAt, undefined);
    assert.deepEqual(reads(aEvents), [
      { type: "read", chatId: group.id, readAt: sent.createdAt, unread: false },
    ]);
    assert.deepEqual(reads(bEvents[0]), []);
    // 别的对话不受影响。
    assert.equal((await chatOf(b, bot.chatId)).unread, false);
  });

  test("逐条已读只把名单给作者，重复、本人和跨对话上报无效，也不清除未读", async () => {
    const url = `/api/chats/${group.id}/receipts`;
    const messageId = (await a.get<{ messages: Message[] }>(`/api/chats/${group.id}/messages`)).body
      .messages[0]!.id;
    const body = { messageIds: [messageId, messageId] };
    assert.equal((await testClient(deps.http).get(url)).status, 401);
    assert.equal((await b.post(url, { messageIds: [] })).status, 400);
    await a.post(url, body);
    await b.post(`/api/chats/${bot.chatId}/receipts`, body);
    assert.deepEqual((await a.get(url)).body, []);
    aEvents.length = 0;
    for (let i = 0; i < 2; i++) assert.equal((await b.post(url, body)).status, 200);
    assert.deepEqual(aEvents, [{ type: "receipts", chatId: group.id }]);
    assert.deepEqual((await a.get(url)).body, [{ messageId, count: 1, readerIds: [bId] }]);
    assert.deepEqual((await b.get(url)).body, [{ messageId, count: 1 }]);
    assert.equal((await chatOf(b, group.id)).unread, true);
  });

  test("第三位成员只能看人数，离队后从统计中移除", async () => {
    const c = testClient(deps.http);
    const invite = (await a.post<Invite>("/api/invites")).body;
    const id = memberId(
      (
        await c.post<SessionState>(`/api/invites/${invite.token}/accept`, {
          ...wang,
          name: "小李",
          email: "li@example.com",
        })
      ).body,
    );
    const url = `/api/chats/${group.id}/receipts`;
    const messageId = (await a.get<{ messages: Message[] }>(`/api/chats/${group.id}/messages`)).body
      .messages[0]!.id;
    assert.deepEqual((await c.get(url)).body, [{ messageId, count: 1 }]);
    await c.post(url, { messageIds: [messageId] });
    assert.deepEqual((await b.get(url)).body, [{ messageId, count: 2 }]);
    await t.db.delete(users).where(eq(users.id, id));
    assert.deepEqual((await a.get(url)).body, [{ messageId, count: 1, readerIds: [bId] }]);
  });

  test("B 标记已读：响应是新的未读状态，B 的两个连接都收到 read，A 收不到", async () => {
    const page = (
      await b.get<{ messages: Message[] }>(`/api/chats/${group.id}/messages`)
    ).body.messages.at(-1)!;
    aEvents.length = 0;
    const res = await b.post<ReadState>(`/api/chats/${group.id}/read`, { messageId: page.id });
    assert.deepEqual([res.status, res.body], [200, { readAt: page.createdAt, unread: false }]);
    for (const list of bEvents)
      assert.deepEqual(reads(list), [
        { type: "read", chatId: group.id, readAt: page.createdAt, unread: false },
      ]);
    assert.deepEqual(reads(aEvents), []);
    assert.equal((await chatOf(b, group.id)).unread, false);
  });

  test("首条未读在最新一页之前，部分已读后定位和数量一起更新", async () => {
    const chat = (await a.post<Chat>("/api/chats", { name: "交接" })).body;
    const path = `/api/chats/${chat.id}`;
    const ids: string[] = [];
    for (let i = 0; i < 52; i++)
      ids.push((await a.post<Message>(path + "/messages", { text: String(i) })).body.id);
    assert.deepEqual((await b.get(path + "/unread")).body, { count: 52, firstId: ids[0] });
    await b.post(path + "/read", { messageId: ids[49] });
    assert.deepEqual((await b.get(path + "/unread")).body, { count: 2, firstId: ids[50] });
    await b.post(path + "/read", { messageId: ids[51] });
    assert.deepEqual((await b.get(path + "/unread")).body, { count: 0 });
  });

  test("只往后推：A 再发一条，B 读到更早的那条时 readAt 不变、仍然未读", async () => {
    const first = (await b.get<{ messages: Message[] }>(`/api/chats/${group.id}/messages`)).body
      .messages[0]!;
    await a.post<Message>(`/api/chats/${group.id}/messages`, { text: "还在吗" });
    assert.equal((await chatOf(b, group.id)).unread, true);
    const res = await b.post<ReadState>(`/api/chats/${group.id}/read`, { messageId: first.id });
    assert.deepEqual(res.body, { readAt: first.createdAt, unread: true, unreadCount: 1 });
    const latest = (
      await b.get<{ messages: Message[] }>(`/api/chats/${group.id}/messages`)
    ).body.messages.at(-1)!;
    const both = await Promise.all([
      b.post<ReadState>(`/api/chats/${group.id}/read`, { messageId: latest.id }),
      b.post<ReadState>(`/api/chats/${group.id}/read`, { messageId: first.id }),
    ]);
    assert.deepEqual(
      both.map((r) => r.status),
      [200, 200],
    );
    assert.deepEqual(await chatOf(b, group.id), {
      ...group,
      lastMessageAt: latest.createdAt,
      preview: "还在吗",
      readAt: latest.createdAt,
      unread: false,
    });
  });

  test("未读条数按成员区分，后来的普通消息不盖掉 @，读过提及后只剩普通未读", async () => {
    const path = `/api/chats/${group.id}`;
    const ping = (await a.post<Message>(path + "/messages", { text: "@小王 请确认" })).body;
    const next = (await a.post<Message>(path + "/messages", { text: "补充说明" })).body;
    const state = await chatOf(b, group.id);
    assert.equal(state.unreadCount, 2);
    assert.equal(state.mentioned, true);
    assert.equal((await chatOf(a, group.id)).mentioned, undefined);
    const partial = await b.post<ReadState>(path + "/read", { messageId: ping.id });
    assert.deepEqual(partial.body, { readAt: ping.createdAt, unread: true, unreadCount: 1 });
    await b.post(path + "/read", { messageId: next.id });
  });

  test("Bot 的回复：执行中不算未读，做完才算；读到它之前那条的人，做完之后又变成未读", async () => {
    const sent = (await b.post<Message>(`/api/chats/${bot.chatId}/messages`, { text: "查磁盘" }))
      .body;
    const job = runner.sent.findLast((m) => m.type === "job");
    assert.ok(job);
    // B 自己发的，Bot 还在执行：B 不是未读。A 看得到 B 的消息，是未读。
    assert.equal((await chatOf(b, bot.chatId)).unread, false);
    assert.equal((await chatOf(a, bot.chatId)).unread, true);
    // A 打开这条对话，最后一条是执行中的回复：读到它。
    const list = (await a.get<{ messages: Message[] }>(`/api/chats/${bot.chatId}/messages`)).body
      .messages;
    const reply = list.at(-1)!;
    assert.equal(reply.run?.status, "running");
    assert.deepEqual((await a.get(`/api/chats/${bot.chatId}/unread`)).body, {
      count: 1,
      firstId: sent.id,
    });
    await a.post(`/api/chats/${bot.chatId}/read`, { messageId: reply.id });
    assert.equal((await chatOf(a, bot.chatId)).unread, false);

    runner.receive({ type: "done", jobId: job.jobId, seq: 1, status: "succeeded" });
    await deps.runs.settled();
    assert.equal((await chatOf(a, bot.chatId)).unread, true);
    assert.equal((await chatOf(b, bot.chatId)).unread, true);
    assert.deepEqual((await a.get(`/api/chats/${bot.chatId}/unread`)).body, {
      count: 1,
      firstId: reply.id,
    });
    // 读到 B 自己那条（排在回复前面）不够；读到回复，做完的时间也算进去。
    await b.post(`/api/chats/${bot.chatId}/read`, { messageId: sent.id });
    assert.equal((await chatOf(b, bot.chatId)).unread, true);
    const state = await b.post<ReadState>(`/api/chats/${bot.chatId}/read`, {
      messageId: reply.id,
    });
    assert.equal(state.body.unread, false);
    assert.ok(state.body.readAt! > reply.createdAt);
  });

  test("任务结束后立刻标记已读（库还没写完时）也看得到结束的时间", async () => {
    await a.post<Message>(`/api/chats/${bot.chatId}/messages`, { text: "再查一次" });
    const job = runner.sent.findLast((m) => m.type === "job");
    assert.ok(job);
    const reply = (
      await a.get<{ messages: Message[] }>(`/api/chats/${bot.chatId}/messages`)
    ).body.messages.at(-1)!;
    runner.receive({ type: "done", jobId: job.jobId, seq: 1, status: "failed", error: "坏了" });
    // 不等 settled：接口自己等写库。
    const state = await a.post<ReadState>(`/api/chats/${bot.chatId}/read`, {
      messageId: reply.id,
    });
    assert.equal(state.body.unread, false);
    assert.equal((await chatOf(a, bot.chatId)).unread, false);
  });

  test("工作环境离线时拒收消息，不改变已读状态", async () => {
    runner.close();
    await deps.persist.settled();
    await b.post(`/api/chats/${bot.chatId}/read`, {
      messageId: (
        await b.get<{ messages: Message[] }>(`/api/chats/${bot.chatId}/messages`)
      ).body.messages.at(-1)!.id,
    });
    const path = `/api/chats/${bot.chatId}/messages`;
    const before = await b.get<{ messages: Message[] }>(path);
    const offline = await b.post<{ error: string }>(path, { text: "在吗" });
    assert.equal(offline.status, 409);
    assert.match(offline.body.error, /工作环境/);
    assert.deepEqual((await b.get(path)).body, before.body);
    assert.equal((await chatOf(b, bot.chatId)).unread, false);
  });

  test("一次查询取全部对话；读到的消息被删时 readAt 照旧；成员被删时记录跟着删", async () => {
    const states = await deps.reads.states(bId);
    assert.equal(states.size, (await b.get<Chat[]>("/api/chats")).body.length);
    const [row] = await t.db.select().from(chatReads).where(eq(chatReads.channelId, group.id));
    assert.ok(row);
    await t.db.delete(messages).where(eq(messages.id, row.messageId!));
    assert.ok((await deps.reads.states(row.userId, group.id)).get(group.id)?.readAt);
    await t.db.delete(users).where(eq(users.id, bId));
    assert.deepEqual(await t.db.select().from(chatReads).where(eq(chatReads.userId, bId)), []);
  });
});
