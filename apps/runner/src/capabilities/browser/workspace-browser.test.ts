/** HTTP 测试服务只监听本机。可选的真实 Chromium 验证浏览器默认连接、脚本和 WebSocket 都可使用。 */
import assert from "node:assert/strict";
import { once } from "node:events";
import { createServer } from "node:http";
import { test } from "node:test";
import { deviceBrowserExecutable } from "./device-browser.ts";
import { createBrowser } from "./index.ts";
import { allowedBrowserUrl } from "./origins.ts";

test("省略站点配置允许内网、环回、Fake-IP 和自定义端口，保留查询与片段", () => {
  const origins = new Set<string>();
  for (const url of [
    "http://localhost:3030/page?q=1#s",
    "http://[::1]:4040/",
    "https://host.lan/",
    "http://198.18.0.1/",
    "https://10.0.0.1:8081/",
  ]) {
    assert.equal(allowedBrowserUrl(url, origins)?.href, url);
  }
  for (const url of [
    "file:///tmp/test",
    "javascript:void(0)",
    "https://user@example.org/",
    "data:text/html,",
  ])
    assert.equal(allowedBrowserUrl(url, origins), undefined);
});

const python = process.env.MINIBOT_TEST_BROWSER_PYTHON;
const browserExecutable = process.env.MINIBOT_TEST_CHROMIUM;
test(
  "Chromium 不配置站点时直连本机 HTTP 和 WebSocket",
  { skip: !python || !browserExecutable, timeout: 50_000 },
  async (t) => {
    assert.ok(browserExecutable);
    await deviceBrowserExecutable(browserExecutable);
    const site = createServer((req, res) => {
      if (req.url !== "/read?team=blue") {
        res.writeHead(404).end();
        return;
      }
      res
        .writeHead(200, { "content-type": "text/html;charset=utf-8" })
        .end(`<h1>本机测试页面</h1><script>new WebSocket('ws://'+location.host+'/live')</script>`);
    });
    site.listen(0, "127.0.0.1");
    await once(site, "listening");
    const address = site.address();
    assert.ok(address && typeof address !== "string");
    const upgraded = new AbortController();
    site.on("upgrade", (req, socket) => {
      if (req.url === "/live") upgraded.abort();
      socket.destroy();
    });
    const browser = createBrowser({
      botId: "fixture",
      sessionId: "fixture",
      python,
      browserExecutable,
      origins: [],
      allowActions: false,
    });
    assert.ok(browser);
    t.after(async () => {
      await browser.close();
      site.closeAllConnections();
      site.close();
    });
    await browser.execute({
      op: "navigate",
      url: `http://127.0.0.1:${address.port}/read?team=blue`,
    });
    assert.match((await browser.execute({ op: "snapshot" })).text, /本机测试页面/);
    if (!upgraded.signal.aborted)
      await once(upgraded.signal, "abort", { signal: AbortSignal.timeout(5000) });
  },
);
