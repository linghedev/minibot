/** 标记的所有者只从当前登录会话取得。 */
import { Hono } from "hono";
import { saveSchema, savedStatusSchema } from "@minibot/protocol/api";
import { type ApiEnv, currentMember } from "#core/http/env.ts";
import { parseBody } from "#core/http/body.ts";
import type { createSavedService } from "./saved.service.ts";
/** 查询包含团队收藏，操作单条记录时限定当前成员。 */
export function createSavedRoutes(saved: ReturnType<typeof createSavedService>) {
  return new Hono<ApiEnv>()
    .get("/saved", async (c) => c.json(await saved.list(currentMember(c).id)))
    .post("/saved", async (c) => {
      await saved.save(currentMember(c).id, await parseBody(c, saveSchema));
      return c.json({ ok: true });
    })
    .patch("/saved/:id", async (c) => {
      await saved.change(
        currentMember(c).id,
        c.req.param("id"),
        (await parseBody(c, savedStatusSchema)).done,
      );
      return c.json({ ok: true });
    })
    .delete("/saved/:id", async (c) => {
      await saved.change(currentMember(c).id, c.req.param("id"));
      return c.json({ ok: true });
    });
}
