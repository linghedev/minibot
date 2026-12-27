import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { REJECT_CODE, REJECT_REASON } from "@minibot/protocol";
import type { ServerEvent, Settings } from "@minibot/protocol/api";
import { createJoinKeyService } from "./join-key.service.ts";
import { settings } from "#core/db/schema/index.ts";
import { joinRunner, FakeSocket, TEST_JOIN_KEY } from "#testing/runner.ts";
import { skipWithoutDatabase, useTestDatabase } from "#testing/database.ts";
import { testClient } from "#testing/client.ts";
import { testDeps, type TestDeps } from "#testing/app.ts";

const boss = { name: "老板", email: "boss@example.com", password: "correct horse" };

describe("更换加入密钥的接口", { skip: skipWithoutDatabase }, () => {
  const t = useTestDatabase();
  let deps: TestDeps;
  let web: ReturnType<typeof testClient>;
  const events: ServerEvent[] = [];

  test("没登录 401；更换后新密钥立刻生效、存进数据库，已经连着的机器不受影响，发 changed", async () => {
    deps = await testDeps(t.db);
    web = testClient(deps.http);
    const anonymous = await web.post("/api/settings/join-key");
    assert.deepEqual([anonymous.status, anonymous.body], [401, { error: "请先登录" }]);
    const host = await joinRunner(deps.hub);
    const second = await joinRunner(deps.hub, { machineId: "m2", name: "db-01", host: false });
    await deps.persist.settled();
    await web.post("/api/setup", boss);
    const page = new FakeSocket();
    deps.events.attach(page.asWebSocket(), { sessionId: "s", member: { ...boss, id: "u" } });
    page.send = (text) => void events.push(JSON.parse(text));

    const res = await web.post<Settings>("/api/settings/join-key");
    assert.equal(res.status, 200);
    assert.equal("joinKey" in res.body, false);
    const key = deps.joinKey.current();
    assert.match(key, /^[0-9a-f]{32}$/);
    assert.notEqual(key, TEST_JOIN_KEY);
    assert.equal(res.body.joinKeyFromEnv, undefined);
    assert.deepEqual(events, [{ type: "changed", resource: "settings" }]);
    assert.equal("joinKey" in (await web.get<Settings>("/api/settings")).body, false);
    const [row] = await t.db.select().from(settings);
    assert.equal(row!.joinKey, key);

    // 已经连着的两台不受影响。
    assert.equal(host.closed, undefined);
    assert.equal(second.closed, undefined);
    assert.ok(deps.hub.isOnline("m2"));

    // 已经加入的机器不靠加入密钥：断开后用自己的机器凭证照常连上。
    second.close();
    await deps.persist.settled();
    const back = await joinRunner(deps.hub, { machineId: "m2", name: "db-01", host: false });
    assert.equal(back.closed, undefined);
    assert.deepEqual(back.sent[0], { type: "welcome", acked: {} });

    // 新旧团队密钥均不能登记工作环境。有效的旧式配置会返回工作环境升级说明。
    const stale = await joinRunner(deps.hub, {
      joinKey: TEST_JOIN_KEY,
      machineId: "m3",
      name: "web-01",
      host: false,
    });
    assert.deepEqual(stale.closed, { code: REJECT_CODE, reason: "加入密钥不对" });
    assert.ok(!deps.hub.isOnline("m3"));
    const fresh = await joinRunner(deps.hub, {
      machineId: "m3",
      name: "web-01",
      host: false,
      joinKey: key,
    });
    assert.deepEqual(fresh.closed, { code: REJECT_CODE, reason: REJECT_REASON.workspace });
    const registered = await joinRunner(deps.hub, { machineId: "m3", name: "web-01", host: false });
    assert.equal(registered.sent[0]?.type, "welcome");
    assert.ok(deps.hub.isOnline("m3"));

    // 再换一次，上一把也不能用了。
    await web.post<Settings>("/api/settings/join-key");
    const again = deps.joinKey.current();
    assert.notEqual(again, key);
    const old = await joinRunner(deps.hub, {
      machineId: "m4",
      name: "x",
      host: false,
      joinKey: key,
    });
    assert.equal(old.closed?.code, REJECT_CODE);
  });

  test("加入密钥来自环境变量时不能更换（409），设置里带 joinKeyFromEnv", async () => {
    const [before] = await t.db.select().from(settings);
    const fixed = createJoinKeyService({ db: t.db, stored: before!.joinKey, env: "from-env" });
    const envDeps = await testDeps(t.db, { joinKey: fixed });
    const client = testClient(envDeps.http);
    await client.post("/api/login", boss);
    const current = await client.get<Settings>("/api/settings");
    assert.deepEqual(["joinKey" in current.body, current.body.joinKeyFromEnv], [false, true]);
    const res = await client.post("/api/settings/join-key");
    assert.equal(res.status, 409);
    assert.match((res.body as { error: string }).error, /MINIBOT_JOIN_KEY/);
    const [after] = await t.db.select().from(settings);
    assert.equal(after!.joinKey, before!.joinKey);
    await assert.rejects(fixed.rotate(), /MINIBOT_JOIN_KEY/);
    // 环境变量中的旧式密钥也不能获得工作环境权限。
    const joined = await joinRunner(envDeps.hub, {
      machineId: "m8",
      host: false,
      joinKey: "from-env",
    });
    assert.equal(joined.closed?.reason, REJECT_REASON.workspace);
    const refused = await joinRunner(envDeps.hub, {
      machineId: "m9",
      host: false,
      joinKey: before!.joinKey,
    });
    assert.equal(refused.closed?.code, REJECT_CODE);
  });

  test("同时更换几次，最后生效的就是数据库里的那一把", async () => {
    const results = await Promise.all([1, 2, 3].map(() => deps.joinKey.rotate()));
    const [row] = await t.db.select().from(settings);
    assert.equal(deps.joinKey.current(), row!.joinKey);
    assert.equal(results.at(-1), row!.joinKey);
  });
});
