// 工作环境的明文连接只用于直连本机。旧版 localhost 入口固定到回环 IP。
import assert from "node:assert/strict";
import { test } from "node:test";
import { workspaceServerUrl } from "./workspace-url.ts";

test("只向已验证的 Server 根地址发送工作环境凭证", () => {
  assert.equal(workspaceServerUrl("https://Example.com:443/", false), "https://example.com");
  assert.equal(workspaceServerUrl("http://localhost:4019", false), "http://127.0.0.1:4019");
  assert.equal(workspaceServerUrl("http://[::1]:3737", true), "http://[::1]:3737");
  for (const site of [
    "http://192.0.2.1",
    "https://example.com/secure",
    "https://user@site.example",
    "http://127.0.0.1.example",
    "https://example.com/?p=1",
    "https://example.com#secret",
    "ws://example.com",
    "https://example.com/a/..",
    "https://a\\@example.com",
    "https://example.com\n",
  ]) {
    assert.throws(() => workspaceServerUrl(site, false));
  }
  assert.throws(() => workspaceServerUrl("https://example.com", true));
  const prior = process.env.NODE_TLS_REJECT_UNAUTHORIZED;
  try {
    process.env.NODE_TLS_REJECT_UNAUTHORIZED = "0";
    assert.throws(() => workspaceServerUrl("https://example.com", false), /证书/);
  } finally {
    if (prior === undefined) delete process.env.NODE_TLS_REJECT_UNAUTHORIZED;
    else process.env.NODE_TLS_REJECT_UNAUTHORIZED = prior;
  }
});
