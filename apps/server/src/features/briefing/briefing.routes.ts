/** 登录成员的只读简报。参与名单和提醒随账号变化，浏览器不能复用另一账号的响应。 */
import type { Briefing } from "@minibot/protocol/api";
import { Hono } from "hono";
import { currentMember, type ApiEnv } from "#core/http/env.ts";
import type { BriefingService } from "./briefing.service.ts";

/** 由外层校验登录会话，成员身份不从查询参数取得。 */
export function createBriefingRoutes(briefing: BriefingService) {
  return new Hono<ApiEnv>().get("/briefing", async (c) => {
    c.header("Cache-Control", "private, no-store");
    return c.json((await briefing.list(currentMember(c).id)) satisfies Briefing);
  });
}
