/** 已登录的团队成员都能查看和更新计划。 */
import { Hono } from "hono";
import { sprintSchema, sprintItemSchema, sprintStatusSchema } from "@minibot/protocol/api";
import { parseBody } from "#core/http/body.ts";
import type { ApiEnv } from "#core/http/env.ts";
import type { createSprintsService } from "./sprints.service.ts";

/** 写入后由客户端重新读取团队计划。 */
export function createSprintsRoutes(service: ReturnType<typeof createSprintsService>) {
  return new Hono<ApiEnv>()
    .get("/sprints", async (c) => c.json(await service.list()))
    .post("/sprints", async (c) => c.json(await service.create(await parseBody(c, sprintSchema))))
    .post("/sprint-items", async (c) => {
      await service.add(await parseBody(c, sprintItemSchema));
      return c.json({ ok: true });
    })
    .patch("/sprint-items", async (c) => {
      await service.update(await parseBody(c, sprintStatusSchema));
      return c.json({ ok: true });
    });
}
