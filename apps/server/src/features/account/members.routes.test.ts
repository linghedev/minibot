import assert from "node:assert/strict";
import { describe, test } from "node:test";
import type {
  Chat,
  Invite,
  InviteStatus,
  Member,
  Message,
  PasswordReset,
  ResetStatus,
  ServerEvent,
  SessionState,
} from "@minibot/protocol/api";
import { eq } from "drizzle-orm";
import { hashToken } from "./passwords.ts";
import { users, sessions } from "#core/db/schema/index.ts";
import { FakeSocket } from "#testing/runner.ts";
import { skipWithoutDatabase, useTestDatabase } from "#testing/database.ts";
import { testClient } from "#testing/client.ts";
import { testDeps, type TestDeps } from "#testing/app.ts";

const boss = { name: "老板", email: "boss@example.com", password: "correct horse" };
const wang = { name: "小王", email: "wang@example.com", password: "battery staple" };

// 这一组测试按顺序进行，共用一套依赖：老板建账号，邀请小王注册。
describe("移除成员的接口", { skip: skipWithoutDatabase }, () => {
  const t = useTestDatabase();
  let deps: TestDeps;
  let api: TestDeps["http"];
  let admin: ReturnType<typeof testClient>;
  let bossId: string;
  const events: ServerEvent[] = [];

  test("没登录 401；不能移除自己（409），没有这个成员 404", async () => {
    deps = await testDeps(t.db);
    api = deps.http;
    admin = testClient(api);
    const res = await admin.delete("/api/members/x");
    assert.deepEqual([res.status, res.body], [401, { error: "请先登录" }]);
    const setup = await admin.post<SessionState>("/api/setup", boss);
    bossId = setup.body.state === "signedIn" ? setup.body.member.id : "";
    const self = await admin.delete(`/api/members/${bossId}`);
    assert.deepEqual(
      [self.status, self.body],
      [409, { error: "不能移除自己。要离开团队，请让别的成员来移除你" }],
    );
    assert.equal((await admin.delete("/api/members/nope")).status, 404);
    assert.equal((await admin.get<Member[]>("/api/members")).body.length, 1);
  });

  test("移除小王：会话立即失效、/ws 断开，生成过的邀请和重置链接作废，说过的话留着，发 changed", async () => {
    const invite = (await admin.post<Invite>("/api/invites")).body;
    const browser = testClient(api);
    const joined = await browser.post<SessionState>(`/api/invites/${invite.token}/accept`, wang);
    assert.ok(joined.body.state === "signedIn");
    const wangId = joined.body.member.id;
    const sessionId = hashToken(joined.setCookie[0]!.split(";")[0]!.split("=")[1]!);
    const page = new FakeSocket();
    deps.events.attach(page.asWebSocket(), { sessionId, member: joined.body.member });
    const watcher = new FakeSocket();
    deps.events.attach(watcher.asWebSocket(), {
      sessionId: "boss-page",
      member: { ...boss, id: bossId },
    });
    watcher.send = (text) => void events.push(JSON.parse(text));

    // 小王在群聊里说一句话，生成一条邀请、给老板生成一条重置链接，自己也有一条别人给他的重置链接。
    const chat = (await browser.post<Chat>("/api/chats", { name: "闲聊" })).body;
    const said = await browser.post<Message>(`/api/chats/${chat.id}/messages`, {
      text: "我先走了",
    });
    assert.equal(said.status, 200);
    const hisInvite = (await browser.post<Invite>("/api/invites")).body;
    const forBoss = (await browser.post<PasswordReset>(`/api/members/${bossId}/reset`)).body;
    const forHim = (await admin.post<PasswordReset>(`/api/members/${wangId}/reset`)).body;

    events.length = 0;
    const res = await admin.delete(`/api/members/${wangId}`);
    assert.deepEqual([res.status, res.body], [200, { ok: true }]);
    assert.deepEqual(events, [
      { type: "changed", resource: "devices" },
      { type: "changed", resource: "members" },
    ]);
    assert.equal(page.closed?.code, 4401);
    assert.deepEqual((await browser.get("/api/session")).body, { state: "signedOut" });
    assert.deepEqual(await t.db.select().from(sessions).where(eq(sessions.userId, wangId)), []);
    assert.deepEqual(
      (await admin.get<Member[]>("/api/members")).body.map((m) => m.id),
      [bossId],
    );

    const guest = testClient(api);
    assert.equal(
      (await guest.get<InviteStatus>(`/api/invites/${hisInvite.token}`)).body.valid,
      false,
    );
    assert.equal((await guest.get<ResetStatus>(`/api/resets/${forBoss.token}`)).body.valid, false);
    assert.equal((await guest.get<ResetStatus>(`/api/resets/${forHim.token}`)).body.valid, false);
    // 老板生成的邀请不受影响。
    const bossInvite = (await admin.post<Invite>("/api/invites")).body;
    assert.equal(
      (await guest.get<InviteStatus>(`/api/invites/${bossInvite.token}`)).body.valid,
      true,
    );

    const page1 = await admin.get<{ messages: Message[] }>(`/api/chats/${chat.id}/messages`);
    assert.deepEqual(
      page1.body.messages.map((m) => [m.author, m.parts]),
      [[{ kind: "member", id: wangId }, [{ kind: "text", text: "我先走了" }]]],
    );
    // 账号已经没了，原来的密码登不上。
    assert.equal((await testClient(api).post("/api/login", wang)).status, 401);
  });
});

describe("成员联系状态", { skip: skipWithoutDatabase }, () => {
  const t = useTestDatabase();
  test("只允许设置自己，过期后隐藏说明，手动恢复会清除状态", async () => {
    const deps = await testDeps(t.db);
    const user = testClient(deps.http);
    const path = "/api/members/me/availability";
    assert.equal((await user.put(path, { status: "busy" })).status, 401);
    await user.post("/api/setup", boss);
    const invite = (await user.post<Invite>("/api/invites")).body;
    const other = testClient(deps.http);
    await other.post("/api/invites/" + invite.token + "/accept", wang);
    const read = async () =>
      (await other.get<Member[]>("/api/members")).body.find((m) => m.email === boss.email)
        ?.availability;
    for (const body of [
      { status: "busy", until: Date.now() - 1 },
      { status: "leave", note: "长".repeat(101) },
      { status: "busy", memberId: "other" },
      { status: "unknown" },
    ])
      assert.equal((await user.put(path, body)).status, 400);
    const busy = { status: "busy", note: "开会", until: Date.now() + 60000 };
    assert.equal((await user.put(path, busy)).status, 200);
    assert.deepEqual(await read(), busy);
    await user.put(path, { status: "available" });
    assert.equal(await read(), undefined);
    await user.put(path, { status: "leave", note: "休假" });
    assert.equal((await read())?.status, "leave");
    await t.db
      .update(users)
      .set({ availability: { status: "leave", note: "休假", until: Date.now() - 1 } })
      .where(eq(users.email, boss.email));
    assert.equal(await read(), undefined);
  });
});
