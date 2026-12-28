/** 成员可以预览草稿，只有单独的确认请求会写入团队历史。 */
import { weekSchema, weeklySchema } from "@minibot/protocol/api";
import { Hono } from "hono";
import { parseBody } from "#core/http/body.ts";
import { currentMember, type ApiEnv } from "#core/http/env.ts";
import type { WeeklyService } from "./weekly.service.ts";

/** 由统一的成员登录中间件保护。 */
export function createWeeklyRoutes(weekly: WeeklyService) {
  return new Hono<ApiEnv>()
    .get("/weekly", async (c) => c.json(await weekly.history()))
    .get("/weekly/:id", async (c) => c.json(await weekly.get(c.req.param("id"))))
    .post("/weekly/draft", async (c) =>
      c.json(await weekly.draft((await parseBody(c, weekSchema)).start)),
    )
    .post("/weekly", async (c) =>
      c.json(await weekly.save(await parseBody(c, weeklySchema), currentMember(c).name)),
    );
}
