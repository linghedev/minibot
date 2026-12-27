/** 全部使用合成的 DNS 结果，不连接外部站点。 */
import assert from "node:assert/strict";
import os from "node:os";
import { test } from "node:test";
import { publicAddress, publicHttpsOrigins, publicWebUrl } from "./public-network.ts";

const v4 = { address: "8.8.8.8", family: 4 };
const v6 = { address: "2606:4700:4700::1111", family: 6 };

test("连接地址只从同一批答案中选取，有本机地址时拒绝整批", (t) => {
  t.mock.method(os, "networkInterfaces", () => ({
    test: [
      { address: "1.1.1.1", family: "IPv4" },
      { address: "fe80::1%en0", family: "IPv6" },
    ],
  }));
  assert.equal(publicAddress([v6, v4]), v4);
  assert.equal(publicAddress([v6]), v6);
  assert.equal(publicAddress([]), undefined);
  for (const address of [
    "1.1.1.1",
    "127.0.0.1",
    "0.0.0.0",
    "10.0.0.1",
    "169.254.169.254",
    "168.63.129.16",
    "192.168.1.11",
    "100.64.0.7",
    "192.0.2.1",
    "invalid",
    "::1",
    "::ffff:127.0.0.1",
    "fe80::1%en0",
    "2001:db8::1",
    "2002:0a00:0001::",
  ]) {
    assert.equal(
      publicAddress([v4, { address, family: address.includes(":") ? 6 : 4 }]),
      undefined,
      address,
    );
  }
  assert.equal(publicAddress([{ ...v6, family: 4 }]), undefined);
});

test("公共网址不含账号、私有主机或异常协议，检索用的网址去掉片段", () => {
  assert.equal(
    publicWebUrl("https://example.org/a?q=1#fragment")?.href,
    "https://example.org/a?q=1",
  );
  for (const value of [
    "https://user:token@example.org",
    "http://example.org",
    "https://foo.local",
    "https://127.0.0.1",
    "https://[::1]",
    "https://0x7f000001",
    "https://example.org:8443",
    "https://example.org\\@localhost/",
    "file:///etc/hosts",
    undefined,
  ])
    assert.equal(publicWebUrl(value), undefined);
});

test("站点授权只接受规范的完整来源，非标准端口需要逐项声明", () => {
  const origin = "https://example.org";
  const secondary = origin + ":8443";
  assert.deepEqual(publicHttpsOrigins([origin, secondary, origin]), new Set([origin, secondary]));
  assert.equal(publicHttpsOrigins([]), undefined);
  for (const value of [
    "",
    origin + "/",
    origin + ":0",
    origin + ":443",
    origin + "#",
    origin + "?",
    "http://example.org",
    "https://u@example.org",
    "https://*.example.org",
    "https://example.test",
    "https://127.0.0.1",
    "https://[::1]",
    "https://169.254.169.254",
    "https://vpn.local",
    "https://EXAMPLE.org",
    "https://example.org.evil.com/path",
    "https://foo\u0000.example.org",
  ])
    assert.equal(publicHttpsOrigins([origin, value]), undefined, value);
});
