import assert from "node:assert/strict";
import { before, describe, test } from "node:test";
import type { Bot, Chat, Message, MessagePage } from "@minibot/protocol/api";
import { testDeps, type TestDeps } from "#testing/app.ts";
import { testClient } from "#testing/client.ts";
import { skipWithoutDatabase, useTestDatabase } from "#testing/database.ts";
import { FakeSocket, joinRunner } from "#testing/runner.ts";

const boss = { name: "老板", email: "boss@example.com", password: "correct horse" };

describe("群成员、负责人和成员消息的路由", { skip: skipWithoutDatabase }, () => {
  const t = useTestDatabase();
  let deps: TestDeps;
  let web: ReturnType<typeof testClient>;
  let runner: FakeSocket;
  let browser: FakeSocket;
  let lead: Bot;
  let second: Bot;
  let third: Bot;

  before(async () => {
    deps = await testDeps(t.db);
    web = testClient(deps.http);
    const unauthorized = await web.patch("/api/chats/nope", { name: "新名称" });
    assert.deepEqual([unauthorized.status, unauthorized.body], [401, { error: "请先登录" }]);
    runner = await joinRunner(deps.hub);
    await deps.persist.settled();
    const setup = await web.post("/api/setup", boss);
    browser = new FakeSocket();
    deps.events.attach(
      browser.asWebSocket(),
      (await deps.authenticate(setup.setCookie[0]!.split(";")[0]!))!,
    );
    await web.patch("/api/settings", { defaultModel: "faux/m" });
    [lead] = (await web.get<Bot[]>("/api/bots")).body as [Bot];
    const create = async (name: string) => {
      const res = await web.post<Bot>("/api/bots", { name, machineId: "m1", prompt: "" });
      assert.equal(res.status, 200, JSON.stringify(res.body));
      return res.body;
    };
    second = await create("团队助手二");
    third = await create("值班 Bot");
  });

  const createGroup = async (body: {
    name: string;
    memberBotIds?: string[];
    leadBotId?: string | null;
  }) => {
    const res = await web.post<Chat>("/api/chats", body);
    assert.equal(res.status, 200);
    assert.equal(res.body.kind, "group");
    return res.body as Extract<Chat, { kind: "group" }>;
  };

  const send = (chat: Chat, text: string, replyTo?: string) =>
    web.post<Message>(`/api/chats/${chat.id}/messages`, { text, replyTo });

  const messagesIn = async (chat: Chat) =>
    (await web.get<MessagePage>(`/api/chats/${chat.id}/messages`)).body.messages;

  async function sendAndFinish(chat: Chat, text: string, targets: Bot[], replyTo?: string) {
    const sentCount = runner.sent.length;
    const res = await send(chat, text, replyTo);
    assert.equal(res.status, 200);
    const jobs = runner.sent.slice(sentCount).filter((m) => m.type === "job");
    assert.deepEqual(
      jobs.map((job) => job.bot.id),
      targets.map((bot) => bot.id),
    );
    for (const job of jobs) {
      runner.receive({
        type: "event",
        jobId: job.jobId,
        seq: 1,
        event: { kind: "text", text: "执行完毕" },
      });
      runner.receive({ type: "done", jobId: job.jobId, seq: 2, status: "succeeded" });
    }
    await deps.runs.settled();
    return jobs;
  }

  test("创建、列出和部分更新群聊设置，返回消息摘要和未读状态", async () => {
    const plain = await createGroup({ name: "普通群聊" });
    assert.deepEqual(plain, { id: plain.id, kind: "group", name: "普通群聊", unread: false });
    const group = await createGroup({
      name: "  值班  ",
      memberBotIds: [second.id, lead.id],
      leadBotId: second.id,
    });
    assert.equal(group.name, "值班");
    assert.deepEqual(group.memberBotIds, [second.id, lead.id]);
    assert.equal(group.leadBotId, second.id);
    assert.deepEqual(
      (await web.get<Chat[]>("/api/chats")).body.find((chat) => chat.id === group.id),
      group,
    );

    await sendAndFinish(group, "联系 @离职助手", []);
    browser.sent.length = 0;
    const renamed = await web.patch<Chat>(`/api/chats/${group.id}`, { name: "新名称" });
    assert.equal(renamed.status, 200);
    assert.deepEqual(renamed.body, {
      ...group,
      name: "新名称",
      readAt: renamed.body.lastMessageAt,
      lastMessageAt: renamed.body.lastMessageAt,
      preview: "联系 @离职助手",
    });
    assert.deepEqual(browser.sent, [{ type: "changed", resource: "chats" }]);

    const opened = await web.patch<Chat>(`/api/chats/${group.id}`, {
      memberBotIds: [],
      leadBotId: null,
    });
    assert.equal(opened.status, 200);
    assert.equal(opened.body.kind, "group");
    assert.equal(opened.body.memberBotIds, undefined);
    assert.equal(opened.body.leadBotId, undefined);
    await sendAndFinish(opened.body, "@值班 Bot 请查一下", [third]);
  });

  test("拒绝重复、已不存在或超出范围的 Bot，错误的编辑不改变群聊", async () => {
    for (const [body, error] of [
      [{ memberBotIds: [lead.id, lead.id] }, "群成员里的 Bot 不能重复"],
      [{ memberBotIds: ["不存在"] }, "群成员中有不存在的 Bot"],
      [{ leadBotId: "不存在" }, "负责人 Bot 不存在"],
      [{ memberBotIds: [second.id], leadBotId: lead.id }, "负责人必须是群成员"],
    ] as const) {
      const res = await web.post("/api/chats", { name: "不会创建", ...body });
      assert.deepEqual([res.status, res.body], [400, { error }]);
    }
    const group = await createGroup({
      name: "原名",
      memberBotIds: [lead.id, second.id],
      leadBotId: lead.id,
    });
    const bad = await web.patch(`/api/chats/${group.id}`, {
      name: "不会改名",
      memberBotIds: [second.id],
    });
    assert.deepEqual([bad.status, bad.body], [400, { error: "负责人必须是群成员" }]);
    const listed = (await web.get<Chat[]>("/api/chats")).body;
    assert.deepEqual(
      listed.find((chat) => chat.id === group.id),
      group,
    );
    assert.ok(!listed.some((chat) => chat.kind === "group" && chat.name === "不会创建"));

    assert.equal((await web.patch("/api/chats/nope", {})).status, 404);
    assert.equal((await web.patch(`/api/chats/${lead.chatId}`, { name: "改名" })).status, 409);
    const reassigned = await web.patch<Chat>(`/api/chats/${group.id}`, {
      memberBotIds: [second.id],
      leadBotId: second.id,
    });
    assert.equal(reassigned.status, 200);
    assert.deepEqual(reassigned.body, {
      ...group,
      memberBotIds: [second.id],
      leadBotId: second.id,
    });
  });

  test("没有负责人时引用 Bot 不派发，正文点名仍派发", async () => {
    const group = await createGroup({ name: "讨论" });
    await sendAndFinish(group, "@团队助手二 看一下", [second]);
    const quote = (await messagesIn(group)).at(-1)!;
    await sendAndFinish(group, "收到", [], quote.id);
    await sendAndFinish(group, "@团队助手 你也看看", [lead], quote.id);
  });

  test("引用不改变点名和负责人规则，群外点名整条拒绝，移出的 Bot 不会被引用或重试唤醒", async () => {
    const group = await createGroup({
      name: "巡检",
      memberBotIds: [lead.id, second.id],
      leadBotId: lead.id,
    });
    await sendAndFinish(group, "请安排今天的巡检", [lead]);
    const jobs = await sendAndFinish(group, "@团队助手二 /skill:inspect 查一下", [second]);
    assert.equal(jobs[0]?.skillCommand, "inspect");
    const quote = (await messagesIn(group)).at(-1)!;

    await sendAndFinish(group, "再查一下", [lead], quote.id);
    await sendAndFinish(group, "@团队助手 你再看一下", [lead], quote.id);
    await sendAndFinish(group, "@团队助手二 @团队助手 对一下", [second, lead]);

    const count = (await messagesIn(group)).length;
    browser.sent.length = 0;
    const denied = await send(group, "@团队助手 @值班 Bot 请对一下");
    assert.deepEqual(
      [denied.status, denied.body],
      [400, { error: "Bot「值班 Bot」不在这个群聊里" }],
    );
    assert.equal((await messagesIn(group)).length, count);
    assert.deepEqual(browser.sent, []);

    assert.equal((await send(group, "@团队助手二 处理失败后重试")).status, 200);
    const failed = (await messagesIn(group)).at(-1)!;
    runner.receive({
      type: "done",
      jobId: failed.run!.id,
      seq: 1,
      status: "failed",
      error: "测试失败",
    });
    await deps.runs.settled();
    assert.equal(
      (await web.patch(`/api/chats/${group.id}`, { memberBotIds: [lead.id] })).status,
      200,
    );
    await sendAndFinish(group, "还有吗", [lead], quote.id);
    assert.equal((await send(group, "@团队助手二 再查一次")).status, 400);
    const retry = await web.post(`/api/messages/${failed.id}/retry`, { runId: failed.run!.id });
    assert.deepEqual(
      [retry.status, retry.body],
      [409, { error: "Bot「团队助手二」不在这个群聊里" }],
    );
  });

  test("删除 Bot 会清理群成员和负责人，旧引用仍按新负责人派发，失效的点名不改派", async () => {
    const group = await createGroup({
      name: "移除成员",
      memberBotIds: [lead.id, third.id],
      leadBotId: third.id,
    });
    await sendAndFinish(group, "检查状态", [third]);
    const quote = (await messagesIn(group)).at(-1)!;
    assert.equal((await web.delete(`/api/bots/${third.id}`)).status, 200);
    const cleaned = (await web.get<Chat[]>("/api/chats")).body.find((chat) => chat.id === group.id);
    assert.equal(cleaned?.kind, "group");
    assert.deepEqual(cleaned.memberBotIds, [lead.id]);
    assert.equal(cleaned.leadBotId, undefined);
    assert.deepEqual(await deps.chats.eligibleBots(group.id), [{ id: lead.id, name: lead.name }]);
    assert.deepEqual(await deps.chats.eligibleBots(lead.chatId), [
      { id: lead.id, name: lead.name },
    ]);
    assert.equal(await deps.chats.eligibleBots("nope"), undefined);
    assert.equal((await web.patch(`/api/chats/${group.id}`, { leadBotId: lead.id })).status, 200);
    await sendAndFinish(group, "还有吗", [lead], quote.id);
    await sendAndFinish(group, "@值班 Bot 再查一下", []);
    await sendAndFinish(group, "发到 ops@example.com", [lead]);
  });

  test("限定群中最后一个 Bot 被删除后，改名也不开放给全队", async () => {
    const last = (await web.post<Bot>("/api/bots", { name: "临时值守", prompt: "" })).body;
    const group = await createGroup({
      name: "仅值守",
      memberBotIds: [last.id],
      leadBotId: last.id,
    });
    assert.equal((await web.delete(`/api/bots/${last.id}`)).status, 200);
    assert.deepEqual(await deps.chats.eligibleBots(group.id), []);
    const route = `/api/chats/${group.id}`;
    const updated = await web.patch<Chat>(route, { name: "待安排" });
    assert.equal(updated.body.kind, "group");
    assert.deepEqual(updated.body.memberBotIds, []);
    assert.equal(updated.body.leadBotId, undefined);
    assert.equal((await web.patch(route, { leadBotId: lead.id })).status, 400);
    assert.equal((await send(group, `@${lead.name} 请核对`)).status, 400);
    assert.deepEqual(await deps.chats.eligibleBots(group.id), []);
    const opened = await web.patch<Chat>(route, { memberBotIds: [], leadBotId: lead.id });
    assert.equal(opened.status, 200);
    assert.equal(opened.body.kind, "group");
    assert.equal(opened.body.memberBotIds, undefined);
    await sendAndFinish(opened.body, "请接手", [lead]);
  });

  test("同时编辑成员和负责人，两个部分更新都会生效", async () => {
    const group = await createGroup({
      name: "并发编辑",
      memberBotIds: [lead.id, second.id],
      leadBotId: lead.id,
    });
    const path = `/api/chats/${group.id}`;
    const [assigned, members] = await Promise.all([
      web.patch<Chat>(path, { leadBotId: second.id }),
      web.patch<Chat>(path, { memberBotIds: [second.id, lead.id] }),
    ]);
    assert.deepEqual([assigned.status, members.status], [200, 200]);
    const saved = (await web.get<Chat[]>("/api/chats")).body.find((chat) => chat.id === group.id);
    assert.deepEqual(saved, {
      ...group,
      memberBotIds: [second.id, lead.id],
      leadBotId: second.id,
    });
  });
});
