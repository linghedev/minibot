/** 审批双方的身份由登录会话确定。 */
import { createApprovalSchema, decideApprovalSchema } from "@minibot/protocol/api";
import { Hono } from "hono";
import { parseBody } from "#core/http/body.ts";
import { type ApiEnv, currentMember } from "#core/http/env.ts";
import type { createApprovalsService } from "./approvals.service.ts";

/** 列表、发起和处理共用当前成员的登录状态。 */
export function createApprovalsRoutes(service: ReturnType<typeof createApprovalsService>) {
  return new Hono<ApiEnv>()
    .get("/approvals", async (c) => c.json(await service.list(currentMember(c).id)))
    .post("/approvals", async (c) => {
      await service.create(currentMember(c).id, await parseBody(c, createApprovalSchema));
      return c.json({ ok: true });
    })
    .post("/approvals/:id/decision", async (c) => {
      await service.decide(
        currentMember(c).id,
        c.req.param("id"),
        await parseBody(c, decideApprovalSchema),
      );
      return c.json({ ok: true });
    });
}
