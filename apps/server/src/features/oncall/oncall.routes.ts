/** 已登录成员共用值班表，交接人的身份只从登录会话取得。 */
import { oncallChangeSchema, type Ok } from "@minibot/protocol/api";
import { Hono } from "hono";
import { parseBody } from "#core/http/body.ts";
import { type ApiEnv, currentMember } from "#core/http/env.ts";
import type { OncallService } from "./oncall.service.ts";

/** 修改成功后由页面重新获取完整排班。 */
export function createOncallRoutes(oncall: OncallService) {
  return new Hono<ApiEnv>()
    .get("/oncall", async (c) => c.json(await oncall.list()))
    .post("/oncall", async (c) => {
      await oncall.change(currentMember(c).id, await parseBody(c, oncallChangeSchema));
      return c.json({ ok: true } satisfies Ok);
    });
}
