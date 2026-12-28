/** 团队书签接口，由上层统一验证成员身份。 */
import { bookmarkBodySchema, createBookmarkBodySchema } from "@minibot/protocol/api";
import { Hono } from "hono";
import { parseBody } from "#core/http/body.ts";
import type { ApiEnv } from "#core/http/env.ts";
import type { createBookmarksService } from "./bookmarks.service.ts";

/** 新建返回编号，编辑和删除只确认结果。 */
export function createBookmarksRoutes(service: ReturnType<typeof createBookmarksService>) {
  return new Hono<ApiEnv>()
    .get("/bookmarks", async (c) => c.json(await service.list()))
    .post("/bookmarks", async (c) =>
      c.json(await service.create(await parseBody(c, createBookmarkBodySchema))),
    )
    .put("/bookmarks/:id", async (c) => {
      await service.update(c.req.param("id"), await parseBody(c, bookmarkBodySchema));
      return c.json({ ok: true });
    })
    .delete("/bookmarks/:id", async (c) => {
      await service.remove(c.req.param("id"));
      return c.json({ ok: true });
    });
}
