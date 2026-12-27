import assert from "node:assert/strict";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { after, before, describe, test } from "node:test";
import { PROTOCOL_VERSION } from "@minibot/protocol";
import type { ClientMessage, ServerEvent } from "@minibot/protocol/api";
import { WebSocket } from "ws";
import type { WebClient } from "./events.ts";
import { mountSockets } from "./sockets.ts";
import { skipWithoutDatabase, useTestDatabase } from "#testing/database.ts";
import { TEST_WORKSPACE_KEY } from "#testing/runner.ts";
import { testClient } from "#testing/client.ts";
import { testDeps, type TestDeps } from "#testing/app.ts";

const boss = { name: "老板", email: "boss@example.com", password: "correct horse" };

async function until(check: () => boolean, ms = 5000) {
  const end = Date.now() + ms;
  while (!check()) {
    if (Date.now() > end) throw new Error("等待超时");
    await new Promise((r) => setTimeout(r, 10));
  }
}

// 这一组起一个真的 HTTP server，用 `ws` 的客户端连：全局的 WebSocket 不能带 Cookie 请求头。
describe("/ws：网页的连接", { skip: skipWithoutDatabase }, () => {
  const t = useTestDatabase();
  let deps: TestDeps;
  let api: TestDeps["http"];
  let server: Server;
  let sockets: { close: () => void };
  let url: string;
  const opened: WebSocket[] = [];

  before(async () => {
    deps = await testDeps(t.db);
    api = deps.http;
    server = createServer();
    sockets = mountSockets(server, deps);
    await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
    url = `ws://127.0.0.1:${(server.address() as AddressInfo).port}`;
  });

  after(() => {
    for (const ws of opened) ws.terminate();
    sockets?.close();
    server?.close();
  });

  // 登录出一个新的登录会话，返回它的 cookie。第一次调用时建账号。
  async function signIn(): Promise<string> {
    const web = testClient(api);
    const first = await web.post("/api/setup", boss);
    const res = first.status === 200 ? first : await web.post("/api/login", boss);
    return res.setCookie[0]!.split(";")[0]!;
  }

  // 连上 `/ws`，返回连接和它收到的事件。握手被拒绝时抛错，错误信息里有状态码。
  async function connect(cookie?: string, path = "/ws") {
    const ws = new WebSocket(url + path, { headers: cookie ? { cookie } : {} });
    opened.push(ws);
    const received: ServerEvent[] = [];
    ws.on("message", (data) => received.push(JSON.parse(String(data))));
    await new Promise<void>((resolve, reject) => {
      ws.once("open", () => resolve());
      ws.once("error", reject);
    });
    return { ws, received };
  }

  test("没登录、cookie 不对时握手被拒绝（401），别的地址直接断开", async () => {
    await assert.rejects(connect(), /401/);
    await assert.rejects(connect("minibot_session=not-a-session"), /401/);
    await assert.rejects(connect(undefined, "/ws/other"));
    await assert.rejects(connect(undefined, "/"));
  });

  test("登录后连上，收到之后发生的事件；机器连上、断开各有事件", async () => {
    const page = await connect(await signIn());
    deps.events.publish({ type: "changed", resource: "settings" });
    await until(() => page.received.length === 1);
    assert.deepEqual(page.received, [{ type: "changed", resource: "settings" }]);

    // 一台真的经 `/ws/runner` 连上来的机器：发 hello，然后断开。
    page.received.length = 0;
    const runner = new WebSocket(`${url}/ws/runner`);
    opened.push(runner);
    await new Promise((r) => runner.once("open", r));
    runner.send(
      JSON.stringify({
        type: "hello",
        protocol: PROTOCOL_VERSION,
        workspaceKey: TEST_WORKSPACE_KEY,
        machineId: "m2",
        name: "file-server",
        os: "linux",
        arch: "x64",
        version: "1.0",
        host: false,
        running: [],
      }),
    );
    await until(() => page.received.some((e) => e.type === "machine" && e.online));
    const machineEvents = () =>
      page.received.filter(
        (e) => e.type === "machine" || (e.type === "changed" && e.resource === "machines"),
      );
    assert.deepEqual(
      machineEvents().map((e) => (e.type === "machine" ? [e.type, e.machineId, e.online] : e)),
      [{ type: "changed", resource: "machines" }, ["machine", "m2", true]],
    );
    runner.close();
    await until(() => machineEvents().length === 3);
    const last = machineEvents()[2]!;
    assert.ok(last.type === "machine" && last.machineId === "m2" && !last.online);
  });

  test("带查询参数的地址也能连；只发给一个登录会话时，别的登录会话收不到", async () => {
    const mine = await signIn();
    const tab1 = await connect(mine, "/ws?tab=1");
    const tab2 = await connect(mine);
    const other = await connect(await signIn());

    const seen: [ClientMessage, WebClient][] = [];
    deps.events.handle("login.answer", (message, from) => void seen.push([message, from]));
    tab1.ws.send(JSON.stringify({ type: "login.answer", loginId: "l1", value: "sk-123" }));
    tab1.ws.send("不是 JSON");
    await until(() => seen.length === 1);
    assert.deepEqual(seen[0]![0], { type: "login.answer", loginId: "l1", value: "sk-123" });
    assert.equal(seen[0]![1].member.email, boss.email);

    // 用收到的 sessionId 回一条只给这个登录会话的事件，再广播一条作为「都处理完了」的标记。
    const step: ServerEvent = {
      type: "login",
      loginId: "l1",
      providerId: "deepseek",
      step: { kind: "done", message: "已接入" },
    };
    deps.events.publishTo(seen[0]![1].sessionId, step);
    deps.events.publish({ type: "changed", resource: "providers" });
    await until(() => other.received.length === 1 && tab2.received.length === 2);
    assert.deepEqual(tab1.received, [step, { type: "changed", resource: "providers" }]);
    assert.deepEqual(tab2.received, tab1.received);
    assert.deepEqual(other.received, [{ type: "changed", resource: "providers" }]);
  });

  test("登出后，这个登录会话的连接被关掉，原来的 cookie 也连不上了", async () => {
    const web = testClient(api);
    const cookie = (await web.post("/api/login", boss)).setCookie[0]!.split(";")[0]!;
    const page = await connect(cookie);
    const other = await connect(await signIn());
    const closed = new Promise<number>((r) => page.ws.once("close", (code) => r(code)));
    assert.equal((await web.post("/api/logout")).status, 200);
    assert.equal(await closed, 4401);
    assert.equal(other.ws.readyState, WebSocket.OPEN);
    await assert.rejects(connect(cookie), /401/);
  });

  test("太大的消息只断开这条连接，server 照常工作", async () => {
    const page = await connect(await signIn());
    const closed = new Promise<number>((r) => page.ws.once("close", (code) => r(code)));
    page.ws.send("x".repeat(70_000));
    assert.equal(await closed, 1009);
    const again = await connect(await signIn());
    deps.events.publish({ type: "changed", resource: "memory" });
    await until(() => again.received.length === 1);
  });
});
