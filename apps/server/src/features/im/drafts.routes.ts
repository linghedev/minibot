/** 团队草稿箱，操作者由当前登录会话提供。 */
import { Hono } from "hono";
import { draftActionSchema, draftPolicySchema } from "@minibot/protocol/api";
import { parseBody } from "#core/http/body.ts";
import { type ApiEnv, currentMember } from "#core/http/env.ts";
import type { DraftsService } from "./drafts.service.ts";

/** 修改后由页面重新读取列表和版本。 */
export function createDraftRoutes(service: DraftsService) {
  return new Hono<ApiEnv>()
    .get("/drafts", async (c) => c.json(await service.list()))
    .put("/drafts/policy/:id", async (c) => {
      await service.configure(c.req.param("id"), await parseBody(c, draftPolicySchema));
      return c.json({ ok: true });
    })
    .post("/drafts/:id", async (c) => {
      await service.act(c.req.param("id"), currentMember(c), await parseBody(c, draftActionSchema));
      return c.json({ ok: true });
    });
}
