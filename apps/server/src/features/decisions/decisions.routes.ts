/** 已登录的团队成员可以核对草稿、确认决策和指定替代项。 */
import { decisionSchema, replaceDecisionSchema } from "@minibot/protocol/api";
import { Hono } from "hono";
import { parseBody } from "#core/http/body.ts";
import { type ApiEnv, currentMember } from "#core/http/env.ts";
import type { DecisionsService } from "./decisions.service.ts";

/** 草稿只读，两个写接口成功后都由网页重新取列表。 */
export function createDecisionsRoutes(service: DecisionsService) {
  return new Hono<ApiEnv>()
    .get("/decisions", async (c) => c.json(await service.list()))
    .get("/decisions/draft/:id", async (c) => c.json(await service.draft(c.req.param("id"))))
    .post("/decisions", async (c) => {
      await service.confirm(await parseBody(c, decisionSchema), currentMember(c).name);
      return c.json({ ok: true });
    })
    .post("/decisions/:id/replace", async (c) => {
      await service.replace(
        c.req.param("id"),
        (await parseBody(c, replaceDecisionSchema)).replacedBy,
      );
      return c.json({ ok: true });
    });
}
