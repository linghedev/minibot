/**
 * 独立域名必须先经过主站一次性授权。验证错误域名、跨站提交、重放、主站退出登录和撤销可见性，
 * 网页使用测试客户端的 Cookie，应用页面单独维护自己的 Cookie。
 */
import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { starterProject } from "#testing/app-project.ts";
import type { HostedApp, SignedIn } from "@minibot/protocol/api";
import { testDeps } from "#testing/app.ts";
import { testClient } from "#testing/client.ts";
import { skipWithoutDatabase, useTestDatabase } from "#testing/database.ts";
import { readHostingConfig } from "./backends.ts";

const main = "https://bot.example.com",
  domain = "apps.example.net",
  site = "https://test." + domain;

test("主站和应用域不能重叠，Cloudflare 配对只接受完整 HTTPS 配置", () => {
  assert.throws(() => readHostingConfig({ MINIBOT_APPS_DOMAIN: "example.com" }, main));
  assert.throws(() => readHostingConfig({ MINIBOT_APPS_DOMAIN: "example.net" }));
  assert.throws(() =>
    readHostingConfig({
      MINIBOT_APPS_GATEWAY: "http://invalid.test",
      MINIBOT_APPS_TOKEN: "a".repeat(32),
    }),
  );
  assert.deepEqual(readHostingConfig({ MINIBOT_APPS_DOMAIN: "*.apps.example.net" }, main), {
    domain,
  });
});

describe("应用子域和主站会话", { skip: skipWithoutDatabase }, () => {
  const database = useTestDatabase();
  test("一次性授权只在指定域名有效，主站退出后子域名立即失效", async (t) => {
    const deps = await testDeps(database.db, { serverUrl: main, hosting: { domain } });
    t.after(() => deps.apps.close());
    const web = testClient(deps.http);
    const login = await web.post<SignedIn>("/api/setup", {
      name: "测试",
      email: "test@example.net",
      password: "correct horse",
    });
    const session = login.setCookie[0]!.split(";")[0]!;
    const app = await deps.apps.create(
      login.body.member,
      { slug: "test", name: "域名验证" },
      starterProject("域名验证"),
    );
    const base = "/api/apps/" + app.id;
    const published = await web.post<HostedApp>(base + "/publish", { version: 1 });
    assert.equal(published.body.url, site + "/");
    const req = (url: string, init?: RequestInit) => deps.http.request(url, init);
    const redirect = await req(site + "/", { headers: { cookie: session } });
    assert.equal(redirect.status, 302);
    assert.equal(redirect.headers.get("location"), main + base + "/authorize");
    assert.equal((await req(site + "/api/bots", { headers: { cookie: session } })).status, 404);
    assert.equal((await req("https://unknown." + domain + "/")).status, 404);
    const handoff = await req(main + base + "/authorize", { headers: { cookie: session } });
    const html = await handoff.text();
    assert.equal(handoff.status, 200, html);
    assert.equal(handoff.headers.get("referrer-policy"), "strict-origin");
    assert.ok(!html.includes(session.split("=")[1]!));
    const ticket = /name="ticket" value="([^"]+)"/.exec(html)![1]!;
    const redeem = (origin: string) =>
      req(site + "/_session", {
        method: "POST",
        headers: { origin, "content-type": "application/x-www-form-urlencoded" },
        body: "ticket=" + ticket,
      });
    assert.equal((await redeem(site)).status, 400);
    assert.equal((await redeem("null")).status, 400);
    const admitted = await redeem(main);
    assert.equal(admitted.status, 303);
    assert.equal((await redeem(main)).status, 410);
    const header = admitted.headers.get("set-cookie")!;
    assert.match(header, /^__Host-minibot_app=/);
    assert.match(header, /HttpOnly/);
    assert.match(header, /Secure/);
    const cookie = header.split(";")[0]!;
    assert.equal((await req(site + "/", { headers: { cookie } })).status, 200);
    const call = (origin: string) =>
      req(site + "/_request", {
        method: "POST",
        headers: { cookie, origin, "content-type": "application/json", "x-minibot-app": "1" },
        body: JSON.stringify({
          version: 1,
          request: { method: "GET", path: "/api/tasks", headers: {}, body: null },
        }),
      });
    assert.equal((await call(main)).status, 400);
    const result = await call(site);
    assert.equal(result.status, 200, await result.text());
    await web.post("/api/logout");
    assert.equal((await req(site + "/", { headers: { cookie } })).status, 302);
    assert.equal((await call(site)).status, 404);
    for (const route of ["authorize", "open", "preview"]) {
      const destination = await req(main + base + "/" + route, {
        headers: { "sec-fetch-mode": "navigate" },
      });
      assert.equal(destination.status, 302);
      assert.equal(
        destination.headers.get("location"),
        "/apps/" + app.id + "?launch=" + (route === "preview" ? "preview" : "open"),
      );
    }
    assert.equal((await req(main + base + "/authorize")).status, 401);
  });
});
