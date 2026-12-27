/**
 * 将发往本机假 MCP 服务的 HTTPS 请求转成 HTTP，测试进程内只允许访问已登记的端口。
 */
import assert from "node:assert/strict";
import http, { type IncomingMessage } from "node:http";
import https, { type RequestOptions } from "node:https";
import { mock } from "node:test";
import { type FakeHttpMcp, startFakeHttpMcp } from "#testing/mcp-fake.ts";

const localPorts = new Set<string>();

mock.method(
  https,
  "request",
  (target: URL, options: RequestOptions, callback: (response: IncomingMessage) => void) => {
    assert.equal(target.protocol, "https:");
    assert.equal(target.hostname, "127.0.0.1");
    assert.ok(localPorts.has(target.port));
    assert.equal(options.agent, false);
    assert.equal(options.rejectUnauthorized, true);
    const local = new URL(target);
    local.protocol = "http:";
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
  return target.href;
}

/** 启动本机假 MCP 服务，返回供 Server 保存和调用的测试地址。 */
export async function startTestMcp(
  options?: Parameters<typeof startFakeHttpMcp>[0],
): Promise<FakeHttpMcp> {
  const server = await startFakeHttpMcp(options);
  return { ...server, url: testMcpUrl(server.url) };
}
