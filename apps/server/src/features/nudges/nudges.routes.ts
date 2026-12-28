/** 登录成员的催办列表、发起、处理和取消。 */
import { createNudgeBodySchema, nudgeIdSchema } from "@minibot/protocol/api";
import { Hono } from "hono";
import { parseBody } from "#core/http/body.ts";
import { currentMember, type ApiEnv } from "#core/http/env.ts";
import { AppError } from "#core/errors.ts";
import type { NudgesService } from "./nudges.service.ts";

function nudgeId(raw: string) {
  const result = nudgeIdSchema.safeParse(raw);
  if (!result.success) throw new AppError("invalid", result.error.issues[0]!.message);
  return result.data;
}
/** 角色由当前成员和催办记录决定。 */
export function createNudgesRoutes(service: NudgesService) {
  return new Hono<ApiEnv>()
    .get("/nudges", async (c) => c.json(await service.list(currentMember(c).id)))
    .post("/nudges", async (c) => {
      await service.create(currentMember(c).id, await parseBody(c, createNudgeBodySchema));
      return c.json({ ok: true });
    })
    .post("/nudges/:id/handle", async (c) => {
      await service.finish(nudgeId(c.req.param("id")), currentMember(c).id, "handle");
      return c.json({ ok: true });
    })
    .delete("/nudges/:id", async (c) => {
      await service.finish(nudgeId(c.req.param("id")), currentMember(c).id, "cancel");
      return c.json({ ok: true });
    });
}
