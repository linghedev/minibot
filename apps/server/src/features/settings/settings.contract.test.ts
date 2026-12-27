/**
 * 设置（默认模型、默认时区、加入密钥）和模型接入（provider 的列表、接入、退出，`/ws` 上的回答和取消）的契约测试：
 * 只经 HTTP 接口和 `/ws` 的事件断言现在的行为，补的是 `settings.routes.test.ts`、`settings.routes.join-key.test.ts`、`providers.routes.test.ts`
 * 没有逐字断言的报错原文、校验的先后和接入过程中的几种结束方式。
 */
import assert from "node:assert/strict";
import { after, describe, test } from "node:test";
import type { Provider, ServerEvent, SessionState, Settings } from "@minibot/protocol/api";
import { settings } from "#core/db/schema/index.ts";
import { testDeps, type TestDeps } from "#testing/app.ts";
import { testClient } from "#testing/client.ts";
import { skipWithoutDatabase, useTestDatabase } from "#testing/database.ts";
import { loginableProvider } from "#testing/models.ts";
import { FakeSocket, TEST_JOIN_KEY } from "#testing/runner.ts";

const boss = { name: "老板", email: "boss@example.com", password: "correct horse" };
// 只能填 API key 的假 provider，和 `providers.routes.test.ts` 用的不是同一个环境变量。
const ENV = "MINIBOT_TEST_CONTRACT_KEYCO_KEY";

type JoinKey = NonNullable<NonNullable<Parameters<typeof testDeps>[1]>["joinKey"]>;

async function until(check: () => boolean | Promise<boolean>, ms = 5000) {
  const end = Date.now() + ms;
  while (!(await check())) {
    if (Date.now() > end) throw new Error("等的事情一直没有发生");
    await new Promise((r) => setTimeout(r, 5));
  }
}

const cookieOf = (setCookie: string[]) => setCookie[0]!.split(";")[0]!;

// 一条网页连接收到的、某一次接入的每一步。
const steps = (page: FakeSocket, loginId: string) =>
  (page.sent as ServerEvent[]).filter((e) => e.type === "login" && e.loginId === loginId);

const lastStep = (page: FakeSocket, loginId: string) => {
  const last = steps(page, loginId).at(-1);
  return last?.type === "login" ? last.step : undefined;
};

// 断言状态码和响应体（出错时是 `{ error: 原文 }`）。
const expect = (res: { status: number; body: unknown }, status: number, body: unknown) =>
  assert.deepEqual([res.status, res.body], [status, body]);

// 这一组测试按顺序进行，共用一套 server。
describe("设置和模型接入的契约", { skip: skipWithoutDatabase }, () => {
  const t = useTestDatabase();
  let deps: TestDeps;
  let web: ReturnType<typeof testClient>;
  let cookie: string;
  // 老板这个登录会话的网页。
  let mine: FakeSocket;

  after(() => {
    delete process.env[ENV];
  });

  async function openPage(sessionCookie: string): Promise<FakeSocket> {
    const client = await deps.authenticate(sessionCookie);
    assert.ok(client, "cookie 对应的登录会话不存在");
    const page = new FakeSocket();
    deps.events.attach(page.asWebSocket(), client);
    return page;
  }

  test("准备：注册一个可以接入的假 provider，老板建账号", async () => {
    deps = await testDeps(t.db);
    deps.models.registerNativeProvider(
      loginableProvider({ id: "keyco", name: "KeyCo", models: ["k1"], envVar: ENV }),
    );
    deps.models.registerNativeProvider(
      loginableProvider({ id: "spareco", name: "SpareCo", models: ["s1"], envVar: `${ENV}_2` }),
    );
    web = testClient(deps.http);
    const setup = await web.post<SessionState>("/api/setup", boss);
    assert.equal(setup.status, 200);
    cookie = cookieOf(setup.setCookie);
  });

  test("POST /providers/:id/login：网页没连上 /ws 时先报 409，不看 provider 和方式", async () => {
    const offline = { error: "网页和 server 的实时连接还没有连上，稍后再试" };
    expect(await web.post("/api/providers/keyco/login", { loginId: "l0" }), 409, offline);
    expect(await web.post("/api/providers/nobody/login", { loginId: "l0" }), 409, offline);
    // 请求体不对时先报请求体。
    expect(await web.post("/api/providers/keyco/login", {}), 400, {
      error: "请求体里要有 loginId",
    });
    mine = await openPage(cookie);
  });

  test("POST /providers/:id/login：请求体、provider、方式不对时的原文", async () => {
    const cases: [string, unknown, number, string][] = [
      ["keyco", {}, 400, "请求体里要有 loginId"],
      ["keyco", { loginId: "   " }, 400, "请求体里要有 loginId"],
      ["keyco", { loginId: 42 }, 400, "请求体里要有 loginId"],
      ["keyco", { loginId: "x".repeat(101) }, 400, "请求体里要有 loginId"],
      ["keyco", { loginId: "x", method: "password" }, 400, "method 只能是 apiKey 或 oauth"],
      ["keyco", { loginId: "x", method: "oauth" }, 400, "KeyCo 不支持用账号登录接入"],
      ["nobody", { loginId: "x" }, 404, "没有这个 provider"],
      [
        "faux",
        { loginId: "x" },
        409,
        "faux 不能在网页里接入：它用的是 server 那台机器上的环境变量或 models.json",
      ],
    ];
    for (const [id, body, status, error] of cases)
      expect(await web.post(`/api/providers/${id}/login`, body), status, { error });
    expect(await web.post("/api/providers/keyco/login", "x"), 400, {
      error: "请求体必须是一个 JSON 对象",
    });
    assert.deepEqual(steps(mine, "x"), []);
  });

  test("同一个 loginId：同一个登录会话再发起只重发最近的一步；别的登录会话用它 409", async () => {
    expect(await web.post("/api/providers/keyco/login", { loginId: "l1" }), 200, { ok: true });
    await until(() => steps(mine, "l1").length === 1);
    const prompt = { kind: "prompt", message: "Enter KeyCo API key", secret: true };
    assert.deepEqual(lastStep(mine, "l1"), prompt);
    expect(await web.post("/api/providers/keyco/login", { loginId: "l1" }), 200, { ok: true });
    assert.equal(steps(mine, "l1").length, 2);
    assert.deepEqual(lastStep(mine, "l1"), prompt);

    const other = testClient(deps.http);
    const signedIn = await other.post<SessionState>("/api/login", boss);
    await openPage(cookieOf(signedIn.setCookie));
    expect(await other.post("/api/providers/keyco/login", { loginId: "l1" }), 409, {
      error: "这个 loginId 正被另一次接入使用",
    });
    // 同一个登录会话拿它去接入别的 provider 也不行；provider 本身的检查在 loginId 之前。
    expect(await web.post("/api/providers/spareco/login", { loginId: "l1" }), 409, {
      error: "这个 loginId 正被另一次接入使用",
    });
    expect(await web.post("/api/providers/faux/login", { loginId: "l1" }), 409, {
      error: "faux 不能在网页里接入：它用的是 server 那台机器上的环境变量或 models.json",
    });
  });

  test("/ws：空的回答丢掉、接着等；发起者取消后以 error 结束，这个 loginId 不能再用", async () => {
    mine.receive({ type: "login.answer", loginId: "l1", value: "   " });
    await new Promise((r) => setTimeout(r, 30));
    assert.equal(steps(mine, "l1").length, 2);
    mine.receive({ type: "login.cancel", loginId: "l1" });
    await until(() => lastStep(mine, "l1")?.kind === "error");
    assert.deepEqual(lastStep(mine, "l1"), { kind: "error", message: "已经取消接入。" });
    expect(await web.post("/api/providers/keyco/login", { loginId: "l1" }), 409, {
      error: "这次接入已经结束了，重试要重新发起",
    });
    assert.equal(
      (await web.get<Provider[]>("/api/providers")).body.find((p) => p.id === "keyco")!.connected,
      false,
    );
  });

  test("同一个 provider 重新发起：上一次以 error 结束并写明被取代", async () => {
    await web.post("/api/providers/keyco/login", { loginId: "l2" });
    await until(() => steps(mine, "l2").length === 1);
    await web.post("/api/providers/keyco/login", { loginId: "l3" });
    await until(() => lastStep(mine, "l2")?.kind === "error");
    assert.deepEqual(lastStep(mine, "l2"), {
      kind: "error",
      message: "KeyCo 的接入被重新发起了，这一次已经取消。",
    });
    await until(() => steps(mine, "l3").length === 1);
    mine.sent.length = 0;
    mine.receive({ type: "login.answer", loginId: "l3", value: "sk-keyco" });
    await until(() => lastStep(mine, "l3")?.kind === "done");
    assert.deepEqual(lastStep(mine, "l3"), {
      kind: "done",
      message: "已经保存 KeyCo 的 API key。它是否有效，要到 Bot 第一次调用模型时才知道。",
    });
    await until(() =>
      mine.sent.some((e: ServerEvent) => e.type === "changed" && e.resource === "providers"),
    );
    const listed = (await web.get<Provider[]>("/api/providers")).body.find((p) => p.id === "keyco");
    assert.deepEqual(listed, {
      id: "keyco",
      name: "KeyCo",
      connected: true,
      source: "apiKey",
      auth: ["apiKey"],
      models: ["keyco/k1"],
      thinkingModels: [],
    });
  });

  test("POST /providers/:id/logout：进行中的接入先以 error 结束；默认模型不是它的时只发 providers 的 changed", async () => {
    await web.patch("/api/settings", { defaultModel: "faux/m" });
    await web.post("/api/providers/keyco/login", { loginId: "l4" });
    await until(() => steps(mine, "l4").length === 1);
    mine.sent.length = 0;
    expect(await web.post("/api/providers/keyco/logout"), 200, { ok: true });
    assert.deepEqual(
      (mine.sent as ServerEvent[]).filter((e) => e.type !== "login"),
      [{ type: "changed", resource: "providers" }],
    );
    assert.deepEqual(lastStep(mine, "l4"), {
      kind: "error",
      message: "这个 provider 被退出了，这次接入已经取消。",
    });
    assert.equal((await web.get<Settings>("/api/settings")).body.defaultModel, "faux/m");
    expect(await web.post("/api/providers/nobody/logout"), 404, { error: "没有这个 provider" });
  });

  test("POST /providers/:id/logout：靠环境变量接入的 409，原文写明怎么停用", async () => {
    process.env[ENV] = "from-env";
    try {
      expect(await web.post("/api/providers/keyco/logout"), 409, {
        error: `KeyCo 不能在网页里退出：server 上没有存它的凭证。它用的是 server 那台机器的环境里的凭证（${ENV}），要停用它，去掉对应的环境变量再重启 server。`,
      });
    } finally {
      delete process.env[ENV];
    }
  });

  test("PATCH /settings：请求体不是对象、模型写法不对时 400；不发事件", async () => {
    mine.sent.length = 0;
    expect(await web.patch("/api/settings", [1]), 400, { error: "请求体必须是一个 JSON 对象" });
    expect(await web.patch("/api/settings", { defaultModel: 42 }), 400, {
      error: "模型要写成 provider/id 的形式",
    });
    expect(await web.patch("/api/settings", { defaultModel: `faux/${"m".repeat(200)}` }), 400, {
      error: "模型不能超过 200 个字符",
    });
    assert.deepEqual(mine.sent, []);
  });

  test("POST /settings/join-key：加入密钥来自环境变量时 409，原文逐字，不发事件、不改库", async () => {
    const [before] = await t.db.select().from(settings);
    const fromEnv: JoinKey = {
      current: () => "from-env",
      fromEnv: true,
      rotate: () => Promise.reject(new Error("不能更换")),
    };
    const envDeps = await testDeps(t.db, { joinKey: fromEnv });
    const client = testClient(envDeps.http);
    const signedIn = await client.post<SessionState>("/api/login", boss);
    const page = new FakeSocket();
    const who = await envDeps.authenticate(cookieOf(signedIn.setCookie));
    envDeps.events.attach(page.asWebSocket(), who!);
    expect(await client.post("/api/settings/join-key"), 409, {
      error:
        "加入密钥来自环境变量 MINIBOT_JOIN_KEY，不能在网页上更换。要换，改 server 的环境变量后重启 server",
    });
    assert.deepEqual(page.sent, []);
    const [unchanged] = await t.db.select().from(settings);
    assert.equal(unchanged!.joinKey, before!.joinKey);
    const shown = (await client.get<Settings>("/api/settings")).body;
    assert.deepEqual([shown.joinKey, shown.joinKeyFromEnv], ["from-env", true]);
    // 原来那套 server 的加入密钥不受影响。
    assert.equal((await web.get<Settings>("/api/settings")).body.joinKey, TEST_JOIN_KEY);
  });
});
