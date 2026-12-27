/** 站点输入和浏览器导航是两次独立校验。用可控的响应流检查取消、体积上限和错误提示。 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { isTeamUrl, normalizeOrigin, parseHttpsUrl, probeTeam } from "./team.ts";

const origin = "https://bot.example.com";
const signal = new AbortController().signal;
const headers = { "Content-Type": "application/json; charset=UTF-8" };

test("规范化 HTTPS 根站点，保留非默认端口，支持内网名、国际化域名和 IP", () => {
  assert.equal(normalizeOrigin("  HTTPS://BOT.EXAMPLE.COM:443/  "), origin);
  assert.equal(normalizeOrigin("https://intranet:8443"), "https://intranet:8443");
  assert.equal(normalizeOrigin("https://例子.测试"), "https://xn--fsqu00a.xn--0zwm56d");
  assert.equal(normalizeOrigin("https://192.0.2.1/"), "https://192.0.2.1");
  assert.equal(normalizeOrigin("https://[::1]:443/"), "https://[::1]");
  assert.equal(normalizeOrigin("https://[2001:0DB8::a]:65535"), "https://[2001:db8::a]:65535");
});

test("拒绝有歧义的站点原文，URL 解析后会被省略的字段也不能接受", () => {
  for (const input of [
    undefined,
    null,
    [origin],
    "",
    "example.com",
    "http://localhost",
    "file:///tmp",
    "https:////bot.example.com",
    "https://user:pass@host",
    "https://@host",
    "https://host\\@other",
    "https://host/path",
    "https://host/path/..",
    "https://host/%2e",
    "https://host//",
    origin + "?",
    origin + "/#",
    origin + "/?token=secret",
    origin + "\n",
    origin + "\u200B",
    "https://ho\tst",
    "https://host:0",
    "https://host:",
    "https://host:65536",
    "https://host:443:8080",
    "https://[::1]:0",
    "https://[::1]evil.test",
    "https://[::ffff::1]",
    "https://[::1]:443@host",
    "https://[fe80::1%25en0]",
    "https://2001:db8::1",
    "https://127.1",
    "https://0x7f000001",
    "https://%68ost",
    "https://.",
    "https://example..com",
    "https://-host",
    "https://host-.test",
    "https://" + "a".repeat(64) + ".test",
  ])
    assert.equal(normalizeOrigin(input), undefined, String(input));
});

test("链接可带查询和片段，以规范化后的域名和端口判断是否属于团队", () => {
  assert.equal(
    parseHttpsUrl("HTTPS://Bücher.example:443/a?q=1#b")?.href,
    "https://xn--bcher-kva.example/a?q=1#b",
  );
  assert.ok(isTeamUrl("https://例子.测试/a", "https://xn--fsqu00a.xn--0zwm56d"));
  assert.ok(isTeamUrl("https://[::1]:8443/files?user=a@b.com", "https://[::1]:8443"));
  assert.equal(isTeamUrl("https://[::1]:443/files", "https://[::1]:8443"), false);
  assert.equal(isTeamUrl("https://bot.example.com./", origin), false);
  assert.equal(parseHttpsUrl("https://user:pass@bot.example.com/"), undefined);
  assert.equal(parseHttpsUrl("https://example.com\\@bot.example.com/"), undefined);
});

test("只能打开同一 HTTPS 站点的页面，站内链接可以包含查询和片段", () => {
  assert.ok(isTeamUrl(origin, origin));
  assert.ok(isTeamUrl("https://BOT.example.com:443/bots/1?next=@me#part", origin));
  for (const link of [
    origin + ".evil.test",
    origin + ":8443",
    origin + "@other.test",
    "//bot.example.com",
    "https://user@bot.example.com",
    "https://@bot.example.com",
    "https://bot.example.com\\path",
    "https://b\not.example.com",
    "http://bot.example.com",
    "blob:" + origin + "/file",
    "file:///tmp",
    "data:text/html,test",
    "javascript:void(0)",
  ])
    assert.equal(isTeamUrl(link, origin), false, link);
});

test("健康检查只向规范化地址发一次匿名请求，不自动跳转，不使用缓存", async () => {
  let requests = 0;
  const request: typeof fetch = async (url, options) => {
    requests++;
    assert.equal(url, origin + "/api/health");
    assert.equal(options?.method, "GET");
    assert.equal(options?.credentials, "omit");
    assert.equal(options?.redirect, "manual");
    assert.equal(options?.cache, "no-store");
    assert.equal(new Headers(options?.headers).get("authorization"), null);
    assert.ok(options?.signal);
    return new Response('{"ok":true}', { headers });
  };
  await probeTeam(origin, request, signal);
  await assert.rejects(probeTeam("https://user@host", request, signal), /根地址/);
  await assert.rejects(probeTeam(origin, request, AbortSignal.abort()), /已取消/);
  assert.equal(requests, 1);
});

test("重定向、其他页面、错误状态、无效 JSON 和过大响应都不能通过健康检查", async () => {
  for (const response of [
    Response.redirect("https://other.test", 302),
    Response.json({ ok: true }, { status: 500 }),
    new Response(null, { status: 204 }),
    new Response('{"ok":true}', { headers: { "Content-Type": "text/html" } }),
    new Response("{", { headers }),
    Response.json({ ok: "true" }),
    Response.json({ ok: false }),
    new Response('{"ok":true}', { headers: { ...headers, "Content-Length": "99999" } }),
    new Response('{"ok":true}' + " ".repeat(4096), { headers }),
  ])
    await assert.rejects(
      probeTeam(origin, async () => response, signal),
      /未找到 minibot 服务/,
    );
});

test("即使响应没有声明大小，超过上限时也会立即停止分块读取", async () => {
  let cancelled = false;
  const body = new ReadableStream({
    start(controller) {
      controller.enqueue(Buffer.from('{"ok":true}'));
      controller.enqueue(Buffer.alloc(4096, " "));
    },
    cancel() {
      cancelled = true;
    },
  });
  await assert.rejects(
    probeTeam(origin, async () => new Response(body, { headers }), signal),
    /未找到/,
  );
  assert.ok(cancelled);
});

test("即使请求没有响应调用方的取消，也不会继续等待响应头", async () => {
  const controller = new AbortController();
  const pending = probeTeam(origin, () => new Promise(() => {}), controller.signal);
  controller.abort();
  await assert.rejects(pending, /已取消/);
});

test("超时覆盖整个响应读取，停止等待时关闭流", async (t) => {
  const timer = new AbortController();
  const timeout = t.mock.method(AbortSignal, "timeout", () => timer.signal);
  let cancelled = false;
  const response = new Response(
    new ReadableStream({
      cancel() {
        cancelled = true;
      },
    }),
    { headers },
  );
  const pending = probeTeam(origin, async () => response, signal);
  await Promise.resolve();
  timer.abort();
  await assert.rejects(pending, /超时/);
  assert.equal(timeout.mock.calls[0]?.arguments[0], 8000);
  assert.ok(cancelled);
});

test("分别提示证书、网络、超时，不把错误中携带的凭证或地址交给页面", async () => {
  for (const [error, expected] of [
    [new Error("net::ERR_CERT_AUTHORITY_INVALID secret"), /证书/],
    [new Error("net::ERR_CERT_DATE_INVALID secret"), /证书/],
    [new Error("net::ERR_CERT_COMMON_NAME_INVALID secret"), /证书/],
    [
      new TypeError("fetch failed secret", { cause: { code: "UNABLE_TO_VERIFY_LEAF_SIGNATURE" } }),
      /证书/,
    ],
    [new Error("net::ERR_CONNECTION_TIMED_OUT secret"), /超时/],
    [new Error("net::ERR_TIMED_OUT secret"), /超时/],
    [new Error("net::ERR_INTERNET_DISCONNECTED secret"), /无法连接/],
    [new Error("net::ERR_NAME_NOT_RESOLVED secret"), /无法连接/],
    [new Error("Redirect was cancelled secret"), /未找到 minibot 服务/],
  ] as const) {
    await assert.rejects(
      probeTeam(
        origin,
        async () => {
          throw error;
        },
        signal,
      ),
      (shown: Error) => {
        assert.match(shown.message, expected);
        assert.doesNotMatch(shown.message, /secret/);
        assert.equal(shown.cause, undefined);
        return true;
      },
    );
  }
});
