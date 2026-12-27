import assert from "node:assert/strict";
import { once } from "node:events";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { test } from "node:test";
import { WebSocket } from "ws";
import { createHub } from "#core/hub/hub.ts";
import { joinKeyOnly } from "#testing/runner.ts";
import { createEvents } from "./events.ts";
import { mountSockets } from "./sockets.ts";

test("设备入口拒绝 Origin 和未经保护的转发，仅允许直连回环或受信回环代理", async (t) => {
  const server = createServer();
  let attached = 0;
  server.on("upgrade", (request) => {
    if (request.headers["x-test-remote"]) {
      // 仍然在本机建立连接，只替换服务端收到的对端 TCP 地址。
      Object.defineProperty(request.socket, "remoteAddress", { value: "192.0.2.1" });
    }
  });
  const sockets = mountSockets(server, {
    hub: createHub(joinKeyOnly("测试密钥")),
    events: createEvents(),
    authenticate: async () => undefined,
    deviceIdentity: {
      attach() {
        attached++;
      },
    },
  });
  t.after(() => {
    sockets.close();
    return new Promise<void>((resolve) => server.close(() => resolve()));
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const url = `ws://127.0.0.1:${(server.address() as AddressInfo).port}/ws/device`;
  async function connect(headers?: Record<string, string>, path = url): Promise<WebSocket> {
    const ws = new WebSocket(path, headers ? { headers } : {});
    await once(ws, "open");
    return ws;
  }

  await assert.rejects(connect({ origin: "https://minibot.example" }), /403/);
  await assert.rejects(connect({ origin: "null", "x-forwarded-proto": "https" }), /403/);
  await assert.rejects(connect({ host: "minibot.example" }), /403/);
  await assert.rejects(connect({ "x-test-remote": "1" }), /403/);
  await assert.rejects(connect({ "x-test-remote": "1", "x-forwarded-proto": "https" }), /403/);
  await assert.rejects(connect({ "x-forwarded-proto": "http" }), /403/);
  await assert.rejects(connect({ "x-forwarded-proto": "https, http" }), /403/);
  await assert.rejects(connect({ "x-forwarded-for": "192.0.2.1" }), /403/);
  await assert.rejects(connect({ forwarded: "proto=http" }), /403/);
  await assert.rejects(connect(undefined, url + "?code=secret"), /403/);
  const workspace = url.replace("/ws/device", "/ws/runner");
  await assert.rejects(connect({ origin: "https://minibot.example" }, workspace), /403/);
  await assert.rejects(connect({ "x-test-remote": "1" }, workspace), /403/);
  await assert.rejects(connect(undefined, workspace + "?key=secret"), /403/);
  const page = url.replace("/ws/device", "/ws");
  await assert.rejects(connect({ origin: "https://other.example" }, page), /403/);
  await assert.rejects(
    connect({ origin: page.replace("ws://", "http://").replace("/ws", "") }, page),
    /401/,
  );
  assert.equal(attached, 0);
  const local = await connect();
  const proxied = await connect({ host: "minibot.example", "x-forwarded-proto": "https" });
  assert.equal(attached, 2);
  local.close();
  proxied.close();
});
