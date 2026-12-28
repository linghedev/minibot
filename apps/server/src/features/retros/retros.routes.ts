/** 只接受已登录成员的请求，提交身份从会话读取。 */
import { newRetroSchema, retroChangeSchema } from "@minibot/protocol/api";
import { Hono } from "hono";
import { parseBody } from "#core/http/body.ts";
import { currentMember, type ApiEnv } from "#core/http/env.ts";
import type { createRetrosService } from "./retros.service.ts";
/** 列表同时包含收集中和已确认的回顾。 */
export function createRetrosRoutes(service: ReturnType<typeof createRetrosService>) {
  return new Hono<ApiEnv>()
    .get("/retros", async (c) => c.json(await service.list()))
    .post("/retros", async (c) =>
      c.json(await service.create(currentMember(c), await parseBody(c, newRetroSchema))),
    )
    .patch("/retros/:id", async (c) =>
      c.json(
        await service.change(
          currentMember(c),
          c.req.param("id"),
          await parseBody(c, retroChangeSchema),
        ),
      ),
    );
}
