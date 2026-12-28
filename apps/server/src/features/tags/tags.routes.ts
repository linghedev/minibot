/** 团队成员共用资料索引，写入前按操作校验请求体。 */
import { tagChangeSchema } from "@minibot/protocol/api";
import { Hono } from "hono";
import { parseBody } from "#core/http/body.ts";
import type { ApiEnv } from "#core/http/env.ts";
import type { createTagsService } from "./tags.service.ts";

/** 由团队会话中间件检查登录状态。 */
export function createTagsRoutes(service: ReturnType<typeof createTagsService>) {
  return new Hono<ApiEnv>()
    .get("/tags", async (c) => c.json(await service.list()))
    .post("/tags", async (c) => {
      await service.change(await parseBody(c, tagChangeSchema));
      return c.json({ ok: true });
    });
}
