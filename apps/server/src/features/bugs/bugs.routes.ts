/** 登录后的团队缺陷接口，创建和更新使用不同的字段约束。 */
import { createBugSchema, updateBugSchema } from "@minibot/protocol/api";
import { Hono } from "hono";
import { parseBody } from "#core/http/body.ts";
import type { ApiEnv } from "#core/http/env.ts";
import type { createBugService } from "./bugs.service.ts";

/** 由应用统一挂在 /api 下。 */
export function createBugRoutes(service: ReturnType<typeof createBugService>) {
  return new Hono<ApiEnv>()
    .get("/bugs", async (c) => c.json(await service.list()))
    .post("/bugs", async (c) => {
      await service.save({ body: await parseBody(c, createBugSchema) });
      return c.json({ ok: true });
    })
    .patch("/bugs/:id", async (c) => {
      await service.save({ id: c.req.param("id"), body: await parseBody(c, updateBugSchema) });
      return c.json({ ok: true });
    });
}
