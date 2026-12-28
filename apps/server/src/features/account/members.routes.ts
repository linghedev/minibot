/**
 * 成员的接口（PRD A-2），挂在 `/api` 下：`GET /members` 列出，`PUT /members/me/availability` 设置状态，`DELETE /members/:id` 移除（不能移除自己）。
 * 业务规则在 `account.service.ts`。
 */
import { parseBody } from "#core/http/body.ts";
import { availabilitySchema, type Member, type Ok } from "@minibot/protocol/api";
import { Hono } from "hono";
import { type ApiEnv, currentMember } from "#core/http/env.ts";
import type { AccountService } from "./account.service.ts";

/** 列出成员、设置自己的状态和移除成员。 */
export function createMembersRoutes(account: AccountService) {
  return new Hono<ApiEnv>()
    .get("/members", async (c) => c.json((await account.listMembers()) satisfies Member[]))
    .put("/members/me/availability", async (c) => {
      await account.updateAvailability(currentMember(c).id, await parseBody(c, availabilitySchema));
      return c.json({ ok: true } satisfies Ok);
    })
    .delete("/members/:id", async (c) => {
      await account.removeMember(c.req.param("id"), currentMember(c).id);
      return c.json({ ok: true } satisfies Ok);
    });
}
