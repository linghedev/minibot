/** 里程碑接口由团队登录中间件保护，编辑时提交整份表单。 */
import { milestoneBodySchema } from "@minibot/protocol/api";
import { Hono } from "hono";
import { parseBody } from "#core/http/body.ts";
import type { ApiEnv } from "#core/http/env.ts";
import type { MilestonesService } from "./milestones.service.ts";

/** 挂到团队的 API 下。 */
export function createMilestonesRoutes(service: MilestonesService) {
  return new Hono<ApiEnv>()
    .get("/milestones", async (c) => c.json(await service.list()))
    .post("/milestones", async (c) =>
      c.json(await service.save(await parseBody(c, milestoneBodySchema))),
    )
    .put("/milestones/:id", async (c) =>
      c.json(await service.save(await parseBody(c, milestoneBodySchema), c.req.param("id"))),
    )
    .delete("/milestones/:id", async (c) => {
      await service.remove(c.req.param("id"));
      return c.json({ ok: true });
    });
}
