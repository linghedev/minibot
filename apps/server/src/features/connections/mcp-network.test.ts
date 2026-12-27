import assert from "node:assert/strict";
import dns, { type LookupAddress } from "node:dns";
import { test } from "node:test";
import { checkTarget, requestRemote } from "./mcp-network.ts";

test("MCP 拒绝本机、内部、保留及非 HTTPS 的目标", () => {
  for (const url of [
    "https://localhost.",
    "https://service.internal.",
    "https://127.0.0.1",
    "https://10.0.0.1",
    "https://100.100.100.200",
    "https://169.254.169.254",
    "https://192.0.2.5",
    "https://[::1]",
    "https://[::ffff:192.168.0.10]",
    "https://[64:ff9b::a00:1]",
    "https://[fe80::1]",
    "https://[fc00::1]",
    "https://[2002:a00:1::1]",
    "https://[3fff::1]",
  ])
    assert.throws(() => checkTarget(new URL(url)), /本机、内网或保留地址/);
  assert.throws(() => checkTarget(new URL("http://mcp.example")), /HTTP 连接已禁用/);
  assert.throws(
    () => checkTarget(new URL("https://member:synthetic-marker@mcp.example")),
    (error: Error) =>
      /不能包含用户名或密码/.test(error.message) && !error.message.includes("synthetic-marker"),
  );
  assert.doesNotThrow(() => checkTarget(new URL("https://mcp.example/mcp")));
});

test("套接字拒绝 DNS 的混合结果，并在每次请求重新验证地址", async (t) => {
  const answers: LookupAddress[][] = [
    [
      { address: "1.1.1.1", family: 4 },
      { address: "::1", family: 6 },
    ],
    [{ address: "127.0.0.1", family: 4 }],
  ];
  const lookup = t.mock.method(
    dns,
    "lookup",
    (
      hostname: string,
      options: { all: boolean },
      callback: (error: null, addresses: LookupAddress[]) => void,
    ) => {
      assert.equal(hostname, "mcp-test.invalid");
      assert.equal(options.all, true);
      callback(null, answers.shift()!);
    },
  );
  const url = new URL("https://mcp-test.invalid/mcp");
  const headers = { Authorization: "Bearer synthetic-local-marker" };
  for (const method of ["POST", "DELETE"] as const)
    await assert.rejects(
      requestRemote(url, method, headers, AbortSignal.timeout(1000)),
      /本机、内网或保留地址/,
    );
  assert.equal(lookup.mock.callCount(), 2);
});
