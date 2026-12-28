/** 登录成员通过网页维护团队目标，身份取自登录会话。 */
import { goalBodySchema, editGoalSchema } from "@minibot/protocol/api";
import { Hono } from "hono";
import { parseBody } from "#core/http/body.ts";
import { currentMember, type ApiEnv } from "#core/http/env.ts";
import type { createGoalService } from "./goals.service.ts";
/** 目标及其结果一起保存。 */
export function createGoalRoutes(service: ReturnType<typeof createGoalService>) {
  return new Hono<ApiEnv>()
    .get("/goals", async (c) => c.json(await service.list()))
    .post("/goals", async (c) =>
      c.json(await service.create(currentMember(c).id, await parseBody(c, goalBodySchema))),
    )
    .patch("/goals/:id", async (c) =>
      c.json(
        await service.edit(
          currentMember(c).id,
          c.req.param("id"),
          await parseBody(c, editGoalSchema),
        ),
      ),
    )
    .delete("/goals/:id", async (c) => {
      await service.remove(currentMember(c).id, c.req.param("id"));
      return c.json({ ok: true });
    });
}
