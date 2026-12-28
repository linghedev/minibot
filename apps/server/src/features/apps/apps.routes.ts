/**
 * 主站的应用管理接口以及隔离页面使用的网关。即使能构造请求信封也只能访问本站选定应用的
 * /api/ 路由，应用返回的任意正文都包装在 JSON 中，绝不作为主站网页或重定向返回。
 */
import {
  appHostingBodySchema,
  appPinBodySchema,
  appFrameSchema,
  appRequestSchema,
  appRuntimeBodySchema,
  appVersionBodySchema,
  updateAppBodySchema,
} from "@minibot/protocol/api";
import { Hono, type Context } from "hono";
import { bodyLimit } from "hono/body-limit";
import { AppError } from "#core/errors.ts";
import { parseBody, parseQuery } from "#core/http/body.ts";
import { currentMember, type ApiEnv } from "#core/http/env.ts";
import type { AppActor } from "./apps.presenter.ts";
import type { AppsService } from "./apps.service.ts";
import { appPage, childDocument } from "./browser.ts";

/** 请求信封中的正文为 Base64，额外留出路径和请求头的空间。 */
export const limitAppRequest = bodyLimit({
  maxSize: 768 * 1024,
  onError: () => {
    throw new AppError("too-large", "应用请求过大");
  },
});

/** 页面打开时确定版本；后续的提交在版本改变时会被拒绝。 */
export async function openApp(
  apps: AppsService,
  actor: AppActor | undefined,
  id: string,
  preview: boolean,
  endpoint: string,
) {
  const { row, version, html } = await apps.page(actor, id, preview);
  return appPage(row, html, version, endpoint);
}

/** 主站与子域名都经过这个入口。只接受本站页面发起的 JSON 请求，不接受跨站表单。 */
export async function appRequest(
  c: Context,
  apps: AppsService,
  actor: AppActor | undefined,
  id: string,
  preview: boolean,
) {
  if (
    c.req.header("x-minibot-app") !== "1" ||
    c.req.header("content-type")?.split(";")[0] !== "application/json"
  )
    throw new AppError("invalid", "需要通过应用页面发起请求");
  const { version, request } = await parseBody(c, appRequestSchema);
  const url = new URL(request.path, "https://app.invalid/");
  if (url.origin !== "https://app.invalid" || !url.pathname.startsWith("/api/"))
    throw new AppError("invalid", "无效的应用路径");
  const body = request.body === null ? null : Buffer.from(request.body, "base64");
  if (body && body.length > 524288) throw new AppError("too-large", "应用请求不能超过 512 KB");
  if (body && ["GET", "HEAD"].includes(request.method))
    throw new AppError("invalid", "此请求不能包含正文");
  const incoming = new Headers(request.headers);
  const result = await apps.run(
    actor,
    id,
    preview,
    new Request(url, { method: request.method, headers: incoming, body, signal: c.req.raw.signal }),
    { version },
  );
  const bytes = result.body ? Buffer.from(await result.arrayBuffer()) : null;
  if (bytes && bytes.length > 2 * 1024 * 1024)
    throw new AppError("too-large", "应用响应不能超过 2 MB");
  return c.json(
    {
      status: result.status,
      headers: Object.fromEntries(result.headers),
      body: bytes?.toString("base64") ?? null,
    },
    200,
    { "cache-control": "no-store" },
  );
}

/** 未登录时只为用户打开的页面跳转。目标由固定动作和应用 ID 组成，不接受外部返回地址。 */
export function appLogin(c: Context) {
  if (c.req.method !== "GET" || c.req.header("sec-fetch-mode") !== "navigate") return;
  const match = /^\/api\/apps\/([a-f0-9-]+)\/(authorize|open|preview)$/.exec(c.req.path);
  if (!match) return;
  c.header("cache-control", "no-store");
  return c.redirect(
    "/apps/" + match[1] + "?launch=" + (match[2] === "preview" ? "preview" : "open"),
  );
}

/** 管理动作默认走主站登录鉴权，只有正式入口可以继续判断匿名访问权限。 */
export function createAppsRoutes(apps: AppsService) {
  return new Hono<ApiEnv>()
    .use("/apps/*", async (c, next) => {
      if (
        !["GET", "HEAD"].includes(c.req.method) &&
        ["same-site", "cross-site"].includes(c.req.header("sec-fetch-site") ?? "")
      )
        throw new AppError("invalid", "请从本站操作应用");
      await next();
    })
    .get("/apps", async (c) => c.json(await apps.list(currentMember(c))))
    .get("/apps/pins", async (c) =>
      c.json(await apps.pins(currentMember(c)), 200, { "cache-control": "private, no-store" }),
    )
    .patch("/apps/:id/pin", async (c) => {
      const { pinned } = await parseBody(c, appPinBodySchema);
      await apps.pin(currentMember(c), c.req.param("id"), pinned);
      return c.json({ ok: true });
    })
    .patch("/apps/hosting", async (c) =>
      c.json(await apps.configure((await parseBody(c, appHostingBodySchema)).defaultBackend)),
    )
    .get("/apps/:id", async (c) => c.json(await apps.get(currentMember(c), c.req.param("id"))))
    .patch("/apps/:id", async (c) =>
      c.json(
        await apps.update(
          currentMember(c),
          c.req.param("id"),
          await parseBody(c, updateAppBodySchema),
        ),
      ),
    )
    .patch("/apps/:id/runtime", async (c) =>
      c.json(
        await apps.switchRuntime(
          currentMember(c),
          c.req.param("id"),
          await parseBody(c, appRuntimeBodySchema),
        ),
      ),
    )
    .delete("/apps/:id", async (c) => {
      await apps.remove(currentMember(c), c.req.param("id"));
      return c.json({ ok: true });
    })
    .post("/apps/:id/publish", async (c) =>
      c.json(
        await apps.activate(
          currentMember(c),
          c.req.param("id"),
          (await parseBody(c, appVersionBodySchema)).version,
          false,
        ),
      ),
    )
    .post("/apps/:id/rollback", async (c) =>
      c.json(
        await apps.activate(
          currentMember(c),
          c.req.param("id"),
          (await parseBody(c, appVersionBodySchema)).version,
          true,
        ),
      ),
    )
    .get("/apps/:id/frame", async (c) => {
      const { mode, version } = parseQuery(c, appFrameSchema);
      const preview = mode === "preview";
      const { html } = await apps.page(currentMember(c), c.req.param("id"), preview, version);
      return c.json({ html: childDocument(html, true) }, 200, {
        "cache-control": "private, no-store",
        "x-content-type-options": "nosniff",
      });
    })
    .get("/apps/:id/open", async (c) => {
      const actor = c.get("member");
      const id = c.req.param("id");
      try {
        return await openApp(apps, actor, id, false, "/api/apps/" + id + "/request");
      } catch (error) {
        if (!actor && error instanceof AppError && error.kind === "not-found") {
          const login = appLogin(c);
          if (login) return login;
        }
        throw error;
      }
    })
    .get("/apps/:id/preview", (c) =>
      openApp(
        apps,
        currentMember(c),
        c.req.param("id"),
        true,
        "/api/apps/" + c.req.param("id") + "/preview/request",
      ),
    )
    .post("/apps/:id/request", limitAppRequest, (c) =>
      appRequest(c, apps, c.get("member"), c.req.param("id"), false),
    )
    .post("/apps/:id/preview/request", limitAppRequest, (c) =>
      appRequest(c, apps, currentMember(c), c.req.param("id"), true),
    );
}
