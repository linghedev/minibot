/** 置顶仅由本人修改。用两个账号及同一成员的另一台设备验证可见性和刷新范围。 */
import assert from "node:assert/strict";
import { describe, test } from "node:test";
import type { AppPin, Invite, Member, ServerEvent, SignedIn } from "@minibot/protocol/api";
import { testDeps } from "#testing/app.ts";
import { starterProject } from "#testing/app-project.ts";
import { testClient } from "#testing/client.ts";
import { skipWithoutDatabase, useTestDatabase } from "#testing/database.ts";
import { FakeSocket } from "#testing/runner.ts";

describe("应用置顶", { skip: skipWithoutDatabase }, () => {
  const t = useTestDatabase();
  test("成员只可置顶能打开的正式应用，跨设备同步，停用和撤权时隐藏，删除后清理", async (ctx) => {
    const deps = await testDeps(t.db);
    ctx.after(() => deps.apps.close());
    const owner = testClient(deps.http),
      guest = testClient(deps.http),
      other = testClient(deps.http);
    const pins = "/api/apps/pins";
    assert.equal((await guest.get(pins)).status, 401);
    const password = "correct horse";
    const a = (
      await owner.post<SignedIn>("/api/setup", {
        name: "小陈",
        email: "chen@example.test",
        password,
      })
    ).body.member;
    const invite = (await owner.post<Invite>("/api/invites")).body;
    const email = "li@example.test";
    const b = (
      await guest.post<SignedIn>("/api/invites/" + invite.token + "/accept", {
        name: "小李",
        email,
        password,
      })
    ).body.member;
    assert.equal((await other.post("/api/login", { email, password })).status, 200);
    const item = await deps.apps.create(
      a,
      { name: "报名表", slug: "meet" },
      starterProject("报名表"),
    );
    const base = "/api/apps/" + item.id;
    const pin = base + "/pin";
    const list = async (web: typeof owner) => (await web.get<AppPin[]>(pins)).body;
    assert.equal((await owner.patch(pin, { pinned: true })).status, 404);
    assert.equal((await guest.patch(pin, { pinned: true })).status, 404);
    assert.equal((await owner.post(base + "/publish", {})).status, 200);
    assert.equal((await guest.patch(pin, { pinned: "true" })).status, 400);
    assert.equal((await guest.patch(pin, { pinned: true, memberId: a.id })).status, 400);
    const events = (member: Member) => {
      const page = new FakeSocket();
      const captured: ServerEvent[] = [];
      deps.events.attach(page.asWebSocket(), { sessionId: crypto.randomUUID(), member });
      page.send = (text) => void captured.push(JSON.parse(text));
      return captured;
    };
    const personal = events(b),
      others = events(a);
    for (let i = 0; i < 2; i++)
      assert.equal((await guest.patch(pin, { pinned: true })).status, 200);
    assert.deepEqual(personal, [{ type: "changed", resource: "app-pins" }]);
    assert.deepEqual(others, []);
    assert.deepEqual(await list(owner), []);
    const first = { id: item.id, name: "报名表" };
    assert.deepEqual(await list(other), [first]);
    const another = await deps.apps.create(
      a,
      { name: "排班表", slug: "shift" },
      starterProject("排班表"),
    );
    const second = "/api/apps/" + another.id;
    assert.equal((await owner.post(second + "/publish", {})).status, 200);
    await Promise.all(
      [guest, other].map(async (client) => {
        assert.equal((await client.patch(second + "/pin", { pinned: true })).status, 200);
      }),
    );
    assert.equal((await guest.patch(pin, { pinned: true })).status, 200);
    assert.deepEqual(await list(guest), [{ id: another.id, name: "排班表" }, first]);
    assert.equal((await owner.delete(second)).status, 200);
    assert.deepEqual(await list(other), [first]);
    await owner.patch(base, { name: "新报名表", enabled: false });
    assert.deepEqual(await list(guest), []);
    await owner.patch(base, { enabled: true, access: "private" });
    assert.equal((await guest.patch(pin, { pinned: true })).status, 404);
    assert.deepEqual(await list(guest), []);
    await owner.patch(base, { access: "members", memberIds: [b.id] });
    assert.deepEqual(await list(guest), [{ id: item.id, name: "新报名表" }]);
    assert.equal((await owner.patch(pin, { pinned: true })).status, 200);
    await owner.patch(base, { access: "private" });
    assert.equal((await other.patch(pin, { pinned: false })).status, 200);
    await owner.patch(base, { access: "team" });
    assert.deepEqual(await list(guest), []);
    assert.deepEqual(await list(owner), [{ id: item.id, name: "新报名表" }]);
    assert.equal((await owner.delete(base)).status, 200);
    assert.deepEqual(await list(owner), []);
  });
});
