/**
 * 登录成员的资料库、阅读器与显式管理操作，以及只凭分享授权访问的两个入口。
 * 公开接口不接受 docId，实际文档、访问者与动作范围由服务层解析。
 */
import {
  canvasSchema,
  presenceSchema,
  suggestSchema,
  commentSchema,
  docReadSchema,
  historyQuerySchema,
  revisionQuerySchema,
  restoreRevisionSchema,
  docsQuerySchema,
  docSinceSchema,
  docSyncSchema,
  importDocSchema,
  intentSchema,
  manageSchema,
  shareSchema,
  visitorSchema,
} from "@minibot/protocol/api";
import { DOC_ARCHIVE_MAX_BYTES, tableQuerySchema } from "@minibot/doc/schema";
import { Hono } from "hono";
import { bodyLimit } from "hono/body-limit";
import { parseBody, parseQuery } from "#core/http/body.ts";
import { currentMember, type ApiEnv } from "#core/http/env.ts";
import type { DocsService } from "./docs.service.ts";

/** 路由挂在 /api 下，分享读取也使用 POST，避免在 URL 里暴露凭据。 */
export function createDocsRoutes(docs: DocsService) {
  return new Hono<ApiEnv>()
    .post("/docs/:id/canvas", async (c) =>
      c.json(
        await docs.canvas(c.req.param("id"), currentMember(c), await parseBody(c, canvasSchema)),
      ),
    )
    .post("/docs/:id/presence", async (c) =>
      c.json(
        await docs.presence(
          c.req.param("id"),
          currentMember(c),
          await parseBody(c, presenceSchema),
        ),
      ),
    )
    .post("/docs/:id/suggest", async (c) =>
      c.json(
        await docs.suggest(c.req.param("id"), currentMember(c), await parseBody(c, suggestSchema)),
      ),
    )
    .get("/docs", async (c) => c.json(await docs.list(parseQuery(c, docsQuerySchema))))
    .post(
      "/docs/import",
      bodyLimit({
        maxSize: DOC_ARCHIVE_MAX_BYTES,
        onError: (c) => c.json({ error: "导入文档超过 16 MB" }, 413),
      }),
      async (c) =>
        c.json(
          await docs.importDoc(currentMember(c), (await parseBody(c, importDocSchema)).snapshot),
        ),
    )
    .get("/docs/:id", async (c) => {
      const { seq, windows } = parseQuery(c, docReadSchema);
      return c.json(
        await docs.open(c.req.param("id"), seq, "member-" + currentMember(c).id, !!windows),
      );
    })
    .get("/docs/:id/comments", async (c) => c.json(await docs.comments.list(c.req.param("id"))))
    .post("/docs/:id/comments", async (c) =>
      c.json(
        await docs.comments.write(
          c.req.param("id"),
          currentMember(c),
          await parseBody(c, commentSchema),
        ),
      ),
    )
    .get("/docs/:id/history", async (c) =>
      c.json(await docs.history(c.req.param("id"), parseQuery(c, historyQuerySchema))),
    )
    .get("/docs/:id/revision", async (c) =>
      c.json(await docs.revision(c.req.param("id"), parseQuery(c, revisionQuerySchema).seq)),
    )
    .post("/docs/:id/restore", async (c) =>
      c.json(
        await docs.restoreRevision(
          c.req.param("id"),
          currentMember(c),
          await parseBody(c, restoreRevisionSchema),
        ),
      ),
    )
    .post("/docs/:id/query", async (c) =>
      c.json(await docs.page(c.req.param("id"), await parseBody(c, tableQuerySchema))),
    )
    .post("/docs/:id/sync", async (c) => {
      const { since, windows } = await parseBody(c, docSyncSchema);
      return c.json(
        await docs.changes(c.req.param("id"), since, "member-" + currentMember(c).id, windows),
      );
    })
    .get("/docs/:id/changes", async (c) =>
      c.json(
        await docs.changes(
          c.req.param("id"),
          parseQuery(c, docSinceSchema).since,
          "member-" + currentMember(c).id,
        ),
      ),
    )
    .post("/docs/:id/request", async (c) =>
      c.json(
        await docs.submit(c.req.param("id"), await parseBody(c, intentSchema), {
          actor: "member-" + currentMember(c).id,
        }),
      ),
    )
    .post("/docs/:id/manage", async (c) =>
      c.json(await docs.manage(c.req.param("id"), await parseBody(c, manageSchema))),
    )
    .get("/docs/:id/permissions", async (c) => c.json(await docs.permissions(c.req.param("id"))))
    .get("/docs/:id/shares", async (c) => c.json(await docs.shares.list(c.req.param("id"))))
    .post("/docs/:id/shares", async (c) =>
      c.json(await docs.shares.create(c.req.param("id"), await parseBody(c, shareSchema))),
    )
    .delete("/docs/:id/shares/:share", async (c) => {
      await docs.shares.revoke(c.req.param("id"), c.req.param("share"));
      return c.json({ ok: true });
    })
    .use("/shared/*", async (c, next) => {
      c.header("Cache-Control", "private, no-store");
      c.header("Referrer-Policy", "no-referrer");
      await next();
    })
    .use(
      "/shared/*",
      bodyLimit({
        maxSize: 64 * 1024,
        onError: (c) => c.json({ error: "分享请求内容过大" }, 413),
      }),
    )
    .post("/shared/:token", async (c) =>
      c.json(
        await docs.shares.open(
          c.req.param("token"),
          await parseBody(c, visitorSchema),
          c.get("member")?.id,
        ),
      ),
    )
    .post("/shared/:token/request", async (c) =>
      c.json(
        await docs.shares.submit(
          c.req.param("token"),
          await parseBody(c, visitorSchema.extend({ intent: intentSchema })),
          c.get("member")?.id,
        ),
      ),
    );
}
