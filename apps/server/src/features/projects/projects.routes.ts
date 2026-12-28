/** 登录后按当前成员读写项目。 */
import { newProjectSchema, projectChangeSchema } from "@minibot/protocol/api";
import { Hono } from "hono";
import { parseBody } from "#core/http/body.ts";
import { type ApiEnv, currentMember } from "#core/http/env.ts";
import type { createProjectsService } from "./projects.service.ts";
/** 挂在团队接口下，跨项目移动也由原项目入口处理。 */
export function createProjectsRoutes(service: ReturnType<typeof createProjectsService>) {
  return new Hono<ApiEnv>()
    .get("/projects", async (c) => c.json(await service.list(currentMember(c).id)))
    .post("/projects", async (c) =>
      c.json(await service.create(currentMember(c).id, await parseBody(c, newProjectSchema))),
    )
    .get("/projects/:id", async (c) =>
      c.json(await service.detail(currentMember(c).id, c.req.param("id"))),
    )
    .patch("/projects/:id", async (c) => {
      await service.change(
        currentMember(c).id,
        c.req.param("id"),
        await parseBody(c, projectChangeSchema),
      );
      return c.json({ ok: true });
    });
}
