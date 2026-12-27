import assert from "node:assert/strict";
import dns from "node:dns";
import { once } from "node:events";
import type { LookupFunction } from "node:net";
import { test } from "node:test";
import { createServer } from "node:tls";
import { checkTarget, requestRemote } from "./mcp-network.ts";

test("MCP 接受 Server 本机、内网、代理的 Fake-IP 和公网 HTTPS 地址", () => {
  for (const url of [
    "https://localhost:8443/mcp",
    "https://calendar/mcp",
    "https://office.local/mcp",
    "https://service.internal.",
    "https://127.0.0.1",
    "https://10.0.0.1",
    "https://192.168.0.10",
    "https://198.18.0.225",
    "https://[::1]",
    "https://[::ffff:192.168.0.10]",
    "https://[fc00::1]",
    "https://mcp.example/mcp",
  ])
    assert.doesNotThrow(() => checkTarget(new URL(url)), url);
});

test("MCP 拒绝明文 HTTP 和带账号或密码的地址，错误里不回显凭证", () => {
  assert.throws(() => checkTarget(new URL("http://127.0.0.1/mcp")), /HTTP 连接已禁用/);
  assert.throws(() => checkTarget(new URL("http://mcp.example")), /HTTP 连接已禁用/);
  assert.throws(
    () => checkTarget(new URL("https://member:synthetic-marker@mcp.example")),
    (error: Error) =>
      /不能包含用户名或密码/.test(error.message) && !error.message.includes("synthetic-marker"),
  );
});

test("域名解析到本机时，MCP 请求和会话关闭都用原域名发起 TLS 握手", async (t) => {
  const names: string[] = [];
  const server = createServer({
    SNICallback(name, done) {
      names.push(name);
      done(new Error("测试只读取握手里的域名，不提供证书"));
    },
  });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  t.after(() => server.close());
  const address = server.address();
  assert.ok(address && typeof address !== "string");
  const url = new URL(`https://mcp-test.invalid:${address.port}/mcp`);
  const lookup = dns.lookup;
  const local: LookupFunction = (hostname, options, callback) => {
    assert.equal(hostname, url.hostname);
    lookup("127.0.0.1", options, callback);
  };
  t.mock.method(dns, "lookup", local);
  for (const method of ["POST", "DELETE"] as const)
    await assert.rejects(requestRemote(url, method, {}, AbortSignal.timeout(3000)));
  assert.deepEqual(names, [url.hostname, url.hostname]);
});
