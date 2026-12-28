/** 通过成员各自的登录会话验证名单、参与状态、未读、点名和撤权。 */
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { before, describe, test } from "node:test";
import {
  type Bot,
  type Chat,
  type CreateChatBody,
  type Invite,
  type Member,
  type Message,
  type MessagePage,
  type SignedIn,
  memberMentionText,
  resolveMentions,
} from "@minibot/protocol/api";
import { eq } from "drizzle-orm";
import { deviceGrants, devices } from "#core/db/schema/index.ts";
import { testDeps, type TestDeps } from "#testing/app.ts";
import { testClient } from "#testing/client.ts";
import { skipWithoutDatabase, useTestDatabase } from "#testing/database.ts";
import { FakeSocket, joinRunner } from "#testing/runner.ts";

type Browser = ReturnType<typeof testClient>;
type Group = Extract<Chat, { kind: "group" }>;

describe("小团队群聊里的人员和 Bot", { skip: skipWithoutDatabase }, () => {
  const t = useTestDatabase();
  let deps: TestDeps;
  let runner: FakeSocket;
  let web: Browser;
  let alice: Member;
  let bob: Member;
  let guest: Browser;
  let bot: Bot;
  const browser = new FakeSocket();

  async function invite(name: string, client = testClient(deps.http)) {
    const { token } = (await web.post<Invite>("/api/invites")).body;
    const signed = await client.post<SignedIn>(`/api/invites/${token}/accept`, {
      name,
      email: randomUUID() + "@example.com",
      password: "correct horse",
    });
    assert.equal(signed.status, 200);
    return { client, member: signed.body.member };
  }

  before(async () => {
    deps = await testDeps(t.db);
    web = testClient(deps.http);
    runner = await joinRunner(deps.hub);
    await deps.persist.settled();
    const setup = await web.post<SignedIn>("/api/setup", {
      name: "小周",
      email: "zhou@example.com",
      password: "correct horse",
    });
    alice = setup.body.member;
    await web.patch("/api/settings", { defaultModel: "faux/m" });
    bot = (await web.get<Bot[]>("/api/bots")).body[0]!;
    ({ client: guest, member: bob } = await invite(bot.name));
    deps.events.attach(browser.asWebSocket(), { sessionId: "同事", member: bob });
  });

  async function create(settings: Partial<CreateChatBody> = {}) {
    const res = await web.post<Group>("/api/chats", { name: "春季上新", ...settings });
    assert.equal(res.status, 200, JSON.stringify(res.body));
    return res.body;
  }

  async function group(client: Browser, id: string) {
    const current = (await client.get<Chat[]>("/api/chats")).body.find((item) => item.id === id);
    assert.equal(current?.kind, "group");
    return current;
  }

  test("创建时补入创建人，编辑按提交顺序保存。名单为空仍受限，恢复全员时清除退出记录", async () => {
    const created = await create({
      memberUserIds: [bob.id],
      memberBotIds: [],
      botScope: "selected",
    });
    const path = "/api/chats/" + created.id;
    assert.deepEqual(created.memberUserIds, [bob.id, alice.id]);
    assert.deepEqual(created.memberBotIds, []);
    assert.equal("autoReply" in created, false);
    for (const memberUserIds of [[bob.id, bob.id], ["不存在"], [""], [null]]) {
      const result = await web.patch(path, { name: "不应保存", memberUserIds });
      assert.equal(result.status, 400);
    }
    assert.deepEqual(await group(guest, created.id), created);
    const cleared = await guest.patch<Group>(path, { memberUserIds: [] });
    assert.deepEqual(cleared.body.memberUserIds, []);
    const restored = await guest.patch<Group>(path, { memberUserIds: null });
    assert.equal("memberUserIds" in restored.body, false);
    const left = await guest.patch<Group>(path + "/membership", { joined: false });
    assert.deepEqual(left.body.excludedUserIds, [bob.id]);
    const renamed = await web.patch<Group>(path, { name: "夏季上新" });
    assert.deepEqual(renamed.body.excludedUserIds, [bob.id]);
    const all = await web.patch<Group>(path, { memberUserIds: null });
    assert.equal("excludedUserIds" in all.body, false);
    assert.equal("memberUserIds" in all.body, false);
    const impersonated = await guest.patch(path + "/membership", {
      joined: true,
      userId: alice.id,
    });
    assert.deepEqual(
      [impersonated.status, impersonated.body],
      [400, { error: "只能修改自己是否加入群聊" }],
    );
    assert.equal(
      (await guest.patch("/api/chats/missing/membership", { joined: true })).status,
      404,
    );
    assert.equal(
      (await guest.patch(`/api/chats/${bot.chatId}/membership`, { joined: true })).status,
      409,
    );
  });

  test("旁观者能看历史。两个独立服务同时加入，进度从当时开始，重复加入不会清掉新未读", async () => {
    const separate = await testDeps(t.db);
    const { client, member } = await invite("小郑", testClient(separate.http));
    const { id } = await create({ memberUserIds: [], botScope: "selected", memberBotIds: [] });
    const path = "/api/chats/" + id;
    const first = await web.post<Message>(path + "/messages", { text: "确定截稿时间" });
    assert.equal(first.status, 200);
    assert.deepEqual((await guest.get<MessagePage>(path + "/messages")).body.messages, [
      first.body,
    ]);
    assert.equal((await group(guest, id)).unread, false);
    assert.equal((await guest.post(path + "/messages", { text: "我还不在群里" })).status, 409);
    browser.sent.length = 0;
    const joined = await Promise.all(
      [guest, client].map((who) => who.patch<Group>(path + "/membership", { joined: true })),
    );
    for (const res of joined) {
      assert.equal(res.status, 200);
      assert.equal(res.body.unread, false);
      assert.equal(res.body.readAt, first.body.createdAt);
    }
    assert.deepEqual(browser.sent, [{ type: "changed", resource: "chats" }]);
    assert.deepEqual(
      new Set((await group(web, id)).memberUserIds),
      new Set([alice.id, bob.id, member.id]),
    );
    await web.post(path + "/messages", { text: "改到下周五" });
    assert.equal((await group(guest, id)).unread, true);
    assert.equal(
      (await guest.patch<Group>(path + "/membership", { joined: true })).body.unread,
      true,
    );
    for (const who of [guest, client]) {
      const exiting = await who.patch<Group>(path + "/membership", { joined: false });
      assert.equal(exiting.body.unread, false);
      assert.deepEqual(
        (await who.patch(path + "/membership", { joined: false })).body,
        exiting.body,
      );
    }
    const third = await web.post<Message>(path + "/messages", { text: "最后落版" });
    assert.equal((await group(guest, id)).unread, false);
    await web.patch(path, { memberUserIds: [bob.id, alice.id] });
    assert.equal((await group(guest, id)).readAt, third.body.createdAt);
    await web.post(path + "/messages", { text: "印刷" });
    await web.patch(path, { memberUserIds: null });
    assert.equal((await group(guest, id)).unread, true);
    assert.equal((await group(client, id)).unread, false);
  });

  test("全员群保留个人退出记录，新账号自动参与，只收注册后的未读，账号删除级联清理", async () => {
    const { id } = await create();
    const path = "/api/chats/" + id;
    await guest.patch(path + "/membership", { joined: false });
    await web.post(path + "/messages", { text: "新同事入职前" });
    const { client, member } = await invite("小刘");
    assert.equal((await group(client, id)).unread, false);
    await web.post(path + "/messages", { text: "欢迎新同事" });
    assert.equal((await group(client, id)).unread, true);
    assert.equal((await group(guest, id)).unread, false);
    assert.equal((await client.post(path + "/messages", { text: "大家好" })).status, 200);
    await client.patch(path + "/membership", { joined: false });
    assert.deepEqual((await group(web, id)).excludedUserIds, [bob.id, member.id]);
    const fixed = await create({ memberUserIds: [member.id] });
    await web.patch("/api/chats/" + fixed.id, { memberUserIds: [member.id] });
    assert.equal((await web.delete("/api/members/" + member.id)).status, 200);
    assert.deepEqual((await group(web, id)).excludedUserIds, [bob.id]);
    assert.deepEqual((await group(web, fixed.id)).memberUserIds, []);
  });

  test("自动接话与固定负责人互斥，指定空 Bot 名单不接收新 Bot，旧空数组恢复全部", async () => {
    const both = { autoReply: true, leadBotId: bot.id };
    assert.equal((await web.post("/api/chats", { name: "冲突", ...both })).status, 400);
    const created = await create({ autoReply: true, botScope: "selected", memberBotIds: [] });
    assert.equal(created.autoReply, true);
    const path = "/api/chats/" + created.id;
    const extra = (
      await web.post<Bot>("/api/bots", { name: "校对员", machineId: "m1", prompt: "" })
    ).body;
    assert.equal((await web.post(path + "/messages", { text: "@校对员" })).status, 400);
    await web.patch(path, { botScope: "all" });
    assert.equal((await web.patch(path, { leadBotId: extra.id })).status, 400);
    const assigned = await web.patch<Group>(path, { leadBotId: extra.id, autoReply: false });
    assert.equal("autoReply" in assigned.body, false);
    assert.equal(assigned.body.leadBotId, extra.id);
    assert.equal((await web.patch(path, { autoReply: true })).status, 400);
    await web.patch(path, { memberBotIds: [extra.id] });
    assert.deepEqual((await web.patch<Group>(path, { botScope: "selected" })).body.memberBotIds, [
      extra.id,
    ]);
    const cleared = await web.patch<Group>(path, {
      leadBotId: null,
      botScope: "selected",
      memberBotIds: [],
    });
    assert.deepEqual(cleared.body.memberBotIds, []);
    const legacy = await web.patch<Group>(path, { memberBotIds: [] });
    assert.equal("memberBotIds" in legacy.body, false);
  });

  test("旧表单不能加回已移除的人，合并后只核对用到的设置，成员顺序也要一致", async () => {
    const { member: colleague } = await invite("同事丙");
    const original = [alice.id, bob.id];
    const { id } = await create({ memberUserIds: original });
    const path = "/api/chats/" + id;
    const expected = { memberUserIds: original, excludedUserIds: [] };
    assert.equal((await web.patch(path, { memberUserIds: [alice.id], expected })).status, 200);
    browser.sent.length = 0;
    const stale = await guest.patch(path, {
      name: "不应改名",
      memberUserIds: [...original, colleague.id],
      expected,
    });
    assert.deepEqual(
      [stale.status, stale.body],
      [409, { error: "群聊设置已变更，请刷新后核对再保存" }],
    );
    assert.deepEqual(browser.sent, []);
    assert.deepEqual((await group(web, id)).memberUserIds, [alice.id]);
    await web.patch(path, { name: "春季上新排期" });
    const merged = [alice.id, colleague.id];
    const saved = await guest.patch<Group>(path, {
      memberUserIds: merged,
      expected: { memberUserIds: [alice.id] },
    });
    assert.deepEqual(saved.body.memberUserIds, merged);
    assert.equal(saved.body.name, "春季上新排期");
    assert.equal(
      (
        await guest.patch(path, {
          memberUserIds: [],
          expected: { memberUserIds: merged.toReversed() },
        })
      ).status,
      409,
    );
    assert.equal(
      (await guest.patch(path, { name: "改名", expected: { name: "春季上新" } })).status,
      409,
    );
    assert.equal((await web.delete("/api/members/" + colleague.id)).status, 200);
    assert.equal(
      (await guest.patch(path, { memberUserIds: merged, expected: { memberUserIds: merged } }))
        .status,
      409,
    );
  });

  test("全员群自动加入人和 Bot 不影响原设置，主动退出后保存旧名单会冲突", async () => {
    const { id } = await create();
    const path = "/api/chats/" + id;
    const expected = {
      memberUserIds: null,
      excludedUserIds: [],
      memberBotIds: null,
      autoReply: false,
      leadBotId: null,
    };
    await invite("新同事");
    await web.post("/api/bots", { name: "值班乙" });
    assert.equal((await web.patch(path, { name: "新同事入职", expected })).status, 200);
    assert.equal((await guest.patch(path + "/membership", { joined: false })).status, 200);
    assert.equal(
      (await web.patch(path, { memberUserIds: [alice.id, bob.id], expected })).status,
      409,
    );
    assert.deepEqual((await group(web, id)).excludedUserIds, [bob.id]);
    const restored = await web.patch<Group>(path, {
      memberUserIds: null,
      expected: { ...expected, excludedUserIds: [bob.id] },
    });
    assert.equal(restored.status, 200);
    assert.equal(restored.body.excludedUserIds, undefined);
    const both = await Promise.all(
      [web, guest].map((client, i) =>
        client.patch(path, {
          name: "并发编辑" + i,
          expected: { name: "新同事入职" },
        }),
      ),
    );
    assert.deepEqual(both.map((response) => response.status).toSorted(), [200, 409]);
  });

  test("过期的 Bot 名单、负责人或自动接话设置不会中止新成员正在执行的任务", async () => {
    const extra = (await web.post<Bot>("/api/bots", { name: "调研员" })).body;
    const { id } = await create({ memberBotIds: [bot.id] });
    const path = "/api/chats/" + id;
    const saved = [bot.id, extra.id];
    await web.patch(path, { memberBotIds: saved, leadBotId: extra.id });
    const prior = runner.sent.length;
    assert.equal((await web.post(path + "/messages", { text: "请调研一下" })).status, 200);
    const job = runner.sent.slice(prior).find((item) => item.type === "job");
    assert.equal(job?.bot.id, extra.id);
    for (const expected of [
      { memberBotIds: [bot.id] },
      { memberBotIds: null },
      { memberBotIds: [] },
      { memberBotIds: saved, leadBotId: null },
      { autoReply: true },
    ]) {
      const result = await guest.patch(path, { memberBotIds: [bot.id], leadBotId: null, expected });
      assert.equal(result.status, 409);
      assert.ok(deps.hub.job(job.jobId));
    }
    assert.deepEqual((await group(web, id)).memberBotIds, saved);
    const updated = await guest.patch<Group>(path, {
      memberBotIds: [bot.id],
      leadBotId: null,
      expected: { memberBotIds: saved, leadBotId: extra.id, autoReply: false },
    });
    assert.deepEqual(updated.body.memberBotIds, [bot.id]);
    assert.equal(deps.hub.job(job.jobId), undefined);
    await deps.runs.settled();
  });

  test("同名的人和 Bot 分开点名，旧文字仍可用。提及随历史和推送保存，重发不能改收件人", async () => {
    const { id } = await create({ memberUserIds: [alice.id, bob.id], leadBotId: bot.id });
    const path = `/api/chats/${id}/messages`;
    const users = [alice, bob];
    const text = "🤝 " + memberMentionText(bob, [bot], users) + " 周四可以吗";
    const mentions = resolveMentions(text, [bot], users);
    const request = { text: " " + text + " ", mentions, clientMessageId: randomUUID() };
    const prior = runner.sent.length;
    browser.sent.length = 0;
    const first = await web.post<Message>(path, request);
    assert.equal(first.status, 200, JSON.stringify(first.body));
    assert.deepEqual(first.body.mentions, mentions);
    assert.deepEqual(first.body.author, { kind: "member", id: alice.id });
    assert.deepEqual(browser.sent.find((item) => item.type === "message")?.message, first.body);
    assert.deepEqual((await web.post(path, request)).body, first.body);
    const changed = await web.post(path, {
      ...request,
      mentions: [{ ...mentions[0], id: alice.id }],
    });
    assert.equal(changed.status, 409);
    assert.deepEqual((await guest.get<MessagePage>(path)).body.messages, [first.body]);
    assert.equal(
      (await guest.post(path, { text: "周四可以", replyTo: first.body.id })).status,
      200,
    );
    assert.equal(
      runner.sent.slice(prior).some((item) => item.type === "job"),
      false,
    );
    const legacy = await guest.post<Message>(path, { text: "@小周 请确认" });
    assert.deepEqual(legacy.body.mentions, [{ kind: "member", id: alice.id, start: 0, end: 3 }]);
    const botText = "@" + bot.name;
    const botMention = { kind: "bot", id: bot.id, start: 0, end: botText.length };
    const count = (await guest.get<MessagePage>(path)).body.messages.length;
    for (const forged of [
      [],
      [{ ...botMention, id: bob.id, kind: "member" }],
      [{ ...botMention, end: 2 }],
      [{ ...botMention, id: "不存在" }],
    ]) {
      assert.equal((await web.post(path, { text: botText, mentions: forged })).status, 400);
    }
    assert.equal((await guest.get<MessagePage>(path)).body.messages.length, count);
    await guest.patch(`/api/chats/${id}/membership`, { joined: false });
    assert.equal((await web.post(path, { text, mentions })).status, 400);
    assert.deepEqual((await web.post(path, request)).body, first.body);
    assert.deepEqual((await guest.get<MessagePage>(path)).body.messages[0]?.mentions, mentions);
  });

  test("明确移除最后一个 Bot 会终止已有任务并撤回该群的设备授权", async () => {
    const { id } = await create({ memberBotIds: [bot.id] });
    const path = "/api/chats/" + id;
    const [device] = await t.db
      .insert(devices)
      .values({
        ownerId: alice.id,
        name: "办公电脑",
        os: "linux",
        credentialHash: "测试凭证",
        policy: { root: "/tmp", capabilities: ["read"], version: "d".repeat(64) },
        enabled: ["read"],
      })
      .returning();
    const scope = { memberId: alice.id, botId: bot.id, machineId: "m1", chatId: id };
    const expiresAt = Date.now() + 60_000;
    const [grant] = await t.db
      .insert(deviceGrants)
      .values({
        ...scope,
        deviceId: device!.id,
        expiresAt: new Date(expiresAt),
        body: { ...scope, kind: "member", version: 1, model: "faux/m", directory: ".", expiresAt },
      })
      .returning();
    const prior = runner.sent.length;
    assert.equal(
      (await web.post(path + "/messages", { text: "@" + bot.name + " 复核文稿" })).status,
      200,
    );
    const job = runner.sent.slice(prior).find((item) => item.type === "job");
    assert.ok(job);
    const cleared = await web.patch<Group>(path, { botScope: "selected", memberBotIds: [] });
    assert.deepEqual(cleared.body.memberBotIds, []);
    assert.equal(deps.hub.job(job.jobId), undefined);
    assert.ok(runner.sent.some((item) => item.type === "abort" && item.jobId === job.jobId));
    const [revoked] = await t.db.select().from(deviceGrants).where(eq(deviceGrants.id, grant!.id));
    assert.ok(revoked?.revokedAt);
    await deps.runs.settled();
  });
});
