/** 团队共用的分工和待办接口，署名只取当前登录成员。 */
import { roleSchema, handoffSchema } from "@minibot/protocol/api";
import { Hono } from "hono";
import { parseBody } from "#core/http/body.ts";
import { currentMember, type ApiEnv } from "#core/http/env.ts";
import type { createRolesService } from "./roles.service.ts";

/** 挂在需要登录的 /api 下。 */
export function createRolesRoutes(service: ReturnType<typeof createRolesService>) {
  return new Hono<ApiEnv>()
    .get("/roles", async (c) => c.json(await service.list()))
    .put("/roles/:kind/:id", async (c) => {
      await service.save(
        c.req.param("kind"),
        c.req.param("id"),
        await parseBody(c, roleSchema),
        currentMember(c).name,
      );
      return c.json({ ok: true });
    })
    .get("/role-handoffs", async (c) => c.json(await service.pending()))
    .post("/role-handoffs", async (c) => {
      await service.assign(await parseBody(c, handoffSchema), currentMember(c).name);
      return c.json({ ok: true });
    })
    .delete("/role-handoffs/:id", async (c) => {
      await service.finish(c.req.param("id"));
      return c.json({ ok: true });
    });
}
