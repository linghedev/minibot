/**
 * 应用域名优先于主站路由匹配。子域名只认绑定本应用的短期会话，不能直接访问主站的 API、文件或登录凭证。
 * 从主站返回时用一次性表单交换，避免把票据写进 URL、访问日志或 Referer。
 */
import { randomBytes } from "node:crypto";
import { Hono, type MiddlewareHandler } from "hono";
import { bodyLimit } from "hono/body-limit";
import { getCookie, setCookie } from "hono/cookie";
import { AppError } from "#core/errors.ts";
import { currentMember, type ApiEnv } from "#core/http/env.ts";
import { handleError } from "#core/http/errors.ts";
import { appRequest, limitAppRequest, openApp } from "./apps.routes.ts";
import type { AppsService } from "./apps.service.ts";

const cookie = "__Host-minibot_app";
const secret = () => randomBytes(32).toString("base64url");
type Grant = { appId: string; sessionId: string; until: number };

function grants(ttl: number) {
  const items = new Map<string, Grant>();
  function read(token: string, appId: string) {
    const entry = items.get(token);
    return entry && entry.until > Date.now() && entry.appId === appId ? entry.sessionId : undefined;
  }
  function issue(sessionId: string, appId: string) {
    const token = secret();
    const now = Date.now();
    for (const [key, entry] of items) if (entry.until <= now) items.delete(key);
    if (items.size >= 4096) throw new AppError("too-many", "应用访问人数过多，请稍后重试");
    items.set(token, { appId, sessionId, until: now + ttl });
    return token;
  }
  return { read, issue, revoke: (token: string) => items.delete(token) };
}

/** 只在部署者配置合法域名时挂载。反向代理需要保留原 Host，拒绝无关的域名。 */
export function appDomains(apps: AppsService, serverUrl: string, domain: string) {
  const tickets = grants(45000);
  const sessions = grants(30 * 60000);
  const origin = (slug: string) => "https://" + slug + "." + domain;
  const grant: MiddlewareHandler<ApiEnv> = async (c) => {
    const id = c.req.param("id")!;
    const { row } = await apps.selected(currentMember(c), id, false);
    const ticket = tickets.issue(c.get("sessionId")!, id);
    const target = origin(row.slug);
    const nonce = secret();
    c.header("cache-control", "no-store");
    // 跨站表单使用 no-referrer 时浏览器会把 Origin 改为 null，只发送主站来源即可核验。
    c.header("referrer-policy", "strict-origin");
    c.header(
      "content-security-policy",
      "default-src 'none'; frame-ancestors 'none'; base-uri 'none'; script-src 'nonce-" +
        nonce +
        "'; form-action " +
        target,
    );
    return c.html(
      '<!doctype html><html lang="zh-CN"><meta charset="utf-8"><form method="post" action="' +
        target +
        '/_session"><input type="hidden" name="ticket" value="' +
        ticket +
        '"><button>打开应用</button></form><script nonce="' +
        nonce +
        '">document.forms[0].submit()</script></html>',
    );
  };
  const site = new Hono<{ Variables: { appId: string; slug: string } }>();
  site.onError(handleError);
  site.use("*", async (c, next) => {
    const slug = new URL(c.req.url).hostname.split(".")[0]!;
    const app = await apps.bySlug(slug);
    if (!app?.enabled || !app.ownerId || !app.activeVersion)
      throw new AppError("not-found", "应用未发布或已停用");
    c.set("appId", app.id);
    c.set("slug", slug);
    c.header("cache-control", "no-store");
    await next();
  });
  site.post("/_session", bodyLimit({ maxSize: 1024 }), async (c) => {
    const id = c.get("appId");
    if (
      c.req.header("origin") !== serverUrl ||
      c.req.header("content-type")?.split(";")[0] !== "application/x-www-form-urlencoded"
    )
      throw new AppError("invalid", "请从 miniBot 打开应用");
    const ticket = new URLSearchParams(await c.req.text()).get("ticket") ?? "";
    const sessionId = tickets.read(ticket, id);
    if (!sessionId) throw new AppError("gone", "应用登录链接已失效，请重新打开");
    tickets.revoke(ticket);
    const actor = await apps.actorForSession(sessionId);
    if (!actor) throw new AppError("unauthenticated", "请先登录");
    await apps.selected(actor, id, false);
    setCookie(c, cookie, sessions.issue(sessionId, id), {
      secure: true,
      httpOnly: true,
      path: "/",
      sameSite: "Lax",
      maxAge: 1800,
    });
    return c.redirect("/", 303);
  });
  async function current(token: string | undefined, id: string) {
    const sessionId = token && sessions.read(token, id);
    return sessionId ? apps.actorForSession(sessionId) : undefined;
  }
  site.get("/", async (c) => {
    const id = c.get("appId");
    const actor = await current(getCookie(c, cookie), id);
    if (!actor && (await apps.bySlug(c.get("slug")))?.access !== "public")
      return c.redirect(serverUrl + "/api/apps/" + id + "/authorize");
    return openApp(apps, actor, id, false, "/_request");
  });
  site.post("/_request", limitAppRequest, async (c) => {
    const id = c.get("appId");
    if (c.req.header("origin") !== origin(c.get("slug")))
      throw new AppError("invalid", "请求来源与应用不一致");
    return appRequest(c, apps, await current(getCookie(c, cookie), id), id, false);
  });
  const route: MiddlewareHandler = async (c, next) => {
    const host = (c.req.header("host") ?? new URL(c.req.url).host)
      .toLowerCase()
      .replace(/:\d+$/, "")
      .replace(/\.$/, "");
    if (host !== domain && !host.endsWith("." + domain)) return next();
    const slug = host.slice(0, -domain.length - 1);
    if (!/^[a-z][a-z0-9-]{0,39}$/.test(slug)) return c.notFound();
    const local = new URL(c.req.url);
    local.host = host;
    return site.fetch(new Request(local, c.req.raw));
  };
  return { route, grant };
}
