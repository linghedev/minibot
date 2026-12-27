/**
 * 把测试用的 HTTPS 地址接到本机的假 MCP 服务。只替换测试进程里的 HTTPS 请求，不给生产代码留绕过网络检查的选项。
 */
import assert from "node:assert/strict";
import http, { type IncomingMessage } from "node:http";
import https, { type RequestOptions } from "node:https";
import { mock } from "node:test";
import { type FakeHttpMcp, startFakeHttpMcp } from "#testing/mcp-fake.ts";

const localPorts = new Set<string>();
const hostname = "mcp-test.invalid";

mock.method(
  https,
  "request",
  (target: URL, options: RequestOptions, callback: (response: IncomingMessage) => void) => {
    assert.equal(target.hostname, hostname);
    assert.ok(localPorts.has(target.port));
    assert.equal(options.agent, false);
    assert.equal(options.rejectUnauthorized, true);
    assert.equal(typeof options.lookup, "function");
    const local = new URL(target);
    local.protocol = "http:";
    local.hostname = "127.0.0.1";
    const { method, headers, signal } = options;
    return http.request(local, { method, headers, signal }, callback);
  },
);

/** 把测试进程的 HTTPS 请求路由到指定的本机假服务。 */
export function testMcpUrl(url: string): string {
  const target = new URL(url);
  assert.equal(target.hostname, "127.0.0.1");
  localPorts.add(target.port);
  target.protocol = "https:";
  target.hostname = hostname;
  return target.href;
}

/** 启动本机假 MCP 服务，返回供 Server 保存和调用的测试地址。 */
export async function startTestMcp(
  options?: Parameters<typeof startFakeHttpMcp>[0],
): Promise<FakeHttpMcp> {
  const server = await startFakeHttpMcp(options);
  return { ...server, url: testMcpUrl(server.url) };
}
