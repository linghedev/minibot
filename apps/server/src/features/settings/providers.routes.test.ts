import assert from "node:assert/strict";
import { describe, test } from "node:test";
import type { Provider, ServerEvent, Settings } from "@minibot/protocol/api";
import { sessions } from "#core/db/schema/index.ts";
import { FakeSocket } from "#testing/runner.ts";
import { loginableProvider } from "#testing/models.ts";
import { skipWithoutDatabase, useTestDatabase } from "#testing/database.ts";
import { testClient } from "#testing/client.ts";
import { testDeps, type TestDeps } from "#testing/app.ts";

const boss = { name: "老板", email: "boss@example.com", password: "correct horse" };
const ENV = "MINIBOT_TEST_WEBCO_KEY";

const tick = () => new Promise((r) => setTimeout(r, 5));

async function until(check: () => boolean) {
  for (let i = 0; i < 400 && !check(); i++) await tick();
  assert.ok(check(), "等的事情一直没有发生");
}

// 这一组测试按顺序进行，共用一套依赖。`webco` 是一个只能填 API key 的假 provider。
describe("模型接入的接口", { skip: skipWithoutDatabase }, () => {
  const t = useTestDatabase();
  let deps: TestDeps;
  let web: ReturnType<typeof testClient>;
  let sessionId: string;
  // 老板这个登录会话的网页，和另一个登录会话的网页。
  const mine = new FakeSocket();
  const theirs = new FakeSocket();
  const webco = async () =>
    (await web.get<Provider[]>("/api/providers")).body.find((p) => p.id === "webco")!;

  test("没登录 401；登录会话没有在线的 /ws 连接时不能发起接入", async () => {
    deps = await testDeps(t.db);
    deps.models.registerNativeProvider(
      loginableProvider({ id: "webco", name: "WebCo", models: ["w1", "w2"], envVar: ENV }),
    );
    web = testClient(deps.http);
    for (const res of [
      await web.get("/api/providers"),
      await web.post("/api/providers/webco/login", { loginId: "l0" }),
      await web.post("/api/providers/webco/logout"),
    ])
      assert.deepEqual([res.status, res.body], [401, { error: "请先登录" }]);

    await web.post("/api/setup", boss);
    const [row] = await t.db.select({ id: sessions.tokenHash }).from(sessions);
    sessionId = row!.id;
    const offline = await web.post("/api/providers/webco/login", { loginId: "l0" });
    assert.equal(offline.status, 409);

    const member = { ...boss, id: "u" };
    deps.events.attach(mine.asWebSocket(), { sessionId, member });
    deps.events.attach(theirs.asWebSocket(), { sessionId: "别人", member });
  });

  test("列表和发起时的校验；没接入的 provider 的模型不能设成默认模型", async () => {
    assert.deepEqual(await webco(), {
      id: "webco",
      name: "WebCo",
      connected: false,
      auth: ["apiKey"],
      models: ["webco/w1", "webco/w2"],
      thinkingModels: [],
    });
    const list = (await web.get<Provider[]>("/api/providers")).body;
    const firstOff = list.findIndex((p) => !p.connected);
    assert.ok(list.slice(firstOff).every((p) => !p.connected));

    const rejected = await web.patch("/api/settings", { defaultModel: "webco/w1" });
    assert.deepEqual(rejected.body, {
      error: "WebCo 还没有接入，不能选它的模型 webco/w1。先在设置里接入 WebCo",
    });

    const cases: [string, unknown, number][] = [
      ["webco", {}, 400],
      ["webco", { loginId: "x", method: "password" }, 400],
      ["webco", { loginId: "x", method: "oauth" }, 400],
      ["nobody", { loginId: "x" }, 404],
    ];
    for (const [id, body, status] of cases)
      assert.equal((await web.post(`/api/providers/${id}/login`, body)).status, status, id);
  });

  test("API key 接入：事件只发给发起的登录会话，只认它的回答；成功后发 changed", async () => {
    mine.sent.length = 0;
    theirs.sent.length = 0;
    const started = await web.post("/api/providers/webco/login", { loginId: "l1" });
    assert.deepEqual([started.status, started.body], [200, { ok: true }]);
    await until(() => mine.sent.length === 1);
    assert.deepEqual(mine.sent[0], {
      type: "login",
      loginId: "l1",
      providerId: "webco",
      step: { kind: "prompt", message: "Enter WebCo API key", secret: true },
    } satisfies ServerEvent);

    // 别的登录会话拿到 loginId 也答不了、取消不了。
    theirs.receive({ type: "login.answer", loginId: "l1", value: "偷来的" });
    theirs.receive({ type: "login.cancel", loginId: "l1" });
    await tick();
    assert.equal(mine.sent.length, 1);

    mine.receive({ type: "login.answer", loginId: "l1", value: "sk-webco" });
    await until(() => mine.sent.length === 3);
    assert.equal(mine.sent[1].step.kind, "done");
    assert.deepEqual(mine.sent[2], { type: "changed", resource: "providers" });
    // 别的网页只收到 changed，收不到这次接入的任何一步。
    assert.deepEqual(theirs.sent, [{ type: "changed", resource: "providers" }]);

    assert.equal((await webco()).source, "apiKey");
    assert.equal((await web.get<Settings>("/api/settings")).body.defaultModel, undefined);
    const picked = await web.patch<Settings>("/api/settings", { defaultModel: "webco/w1" });
    assert.equal(picked.body.defaultModel, "webco/w1");
  });

  test("更换 API key 时不退出提供方，团队默认模型保持不变", async () => {
    mine.sent.length = 0;
    theirs.sent.length = 0;
    const loginId = "replace";
    const res = await web.post("/api/providers/webco/login", { loginId, method: "apiKey" });
    assert.equal(res.status, 200);
    await until(() => mine.sent.length === 1);
    assert.equal(mine.sent[0].step.kind, "prompt");
    assert.equal((await webco()).connected, true);

    mine.receive({ type: "login.answer", loginId, value: "replacement" });
    await until(() => mine.sent.length === 3);
    assert.equal(mine.sent[1].step.kind, "done");
    assert.deepEqual(theirs.sent, [{ type: "changed", resource: "providers" }]);
    assert.equal((await webco()).source, "apiKey");
    assert.equal((await web.get<Settings>("/api/settings")).body.defaultModel, "webco/w1");
  });

  test("退出：删掉凭证，清空它的默认模型，发两个 changed", async () => {
    mine.sent.length = 0;
    const res = await web.post("/api/providers/webco/logout");
    assert.deepEqual([res.status, res.body], [200, { ok: true }]);
    assert.deepEqual(mine.sent, [
      { type: "changed", resource: "settings" },
      { type: "changed", resource: "providers" },
    ]);
    assert.equal((await webco()).connected, false);
    assert.ok(!("defaultModel" in (await web.get<Settings>("/api/settings")).body));

    const again = await web.post("/api/providers/webco/logout");
    assert.deepEqual([again.status, again.body], [409, { error: "WebCo 还没有接入，不用退出" }]);
  });

  test("靠环境变量接入的：列表里是已接入，退出得到明确的错误", async () => {
    process.env[ENV] = "from-env";
    try {
      assert.equal((await webco()).connected, true);
      const res = await web.post<{ error: string }>("/api/providers/webco/logout");
      assert.equal(res.status, 409);
      assert.match(res.body.error, new RegExp(`WebCo 不能在网页里退出.*${ENV}`));
    } finally {
      delete process.env[ENV];
    }
  });

  test("登录会话还有别的连接时接入继续；连接全断了接入就结束", async () => {
    const member = { ...boss, id: "u" };
    const second = new FakeSocket();
    deps.events.attach(second.asWebSocket(), { sessionId, member });
    await web.post("/api/providers/webco/login", { loginId: "l2" });
    await until(() => second.sent.length === 1);
    // 关掉一个标签页：同一个登录会话的另一个还在，接入继续。
    mine.close();
    await tick();
    assert.equal(second.sent.length, 1);
    second.close();

    // 重新连上之后，这次接入已经结束了，不能接着用这个 loginId。
    const back = new FakeSocket();
    deps.events.attach(back.asWebSocket(), { sessionId, member });
    const res = await web.post("/api/providers/webco/login", { loginId: "l2" });
    assert.deepEqual(
      [res.status, res.body],
      [409, { error: "这次接入已经结束了，重试要重新发起" }],
    );
  });
});
