/**
 * 团队用量查询与月度提醒。登录由上层统一检查，统计时区只读团队设置。
 */
import { usageQuerySchema, usageReminderSchema, type UsageReport } from "@minibot/protocol/api";
import { Hono } from "hono";
import { parseBody, parseQuery } from "#core/http/body.ts";
import type { ApiEnv } from "#core/http/env.ts";
import type { UsageService } from "./usage.service.ts";

/** 查询返回各维度的汇总；设置提醒不会启动或停止任务。 */
export function createUsageRoutes(usage: UsageService) {
  return new Hono<ApiEnv>()
    .get("/usage", async (c) =>
      c.json((await usage.read(parseQuery(c, usageQuerySchema))) satisfies UsageReport),
    )
    .put("/usage/reminder", async (c) => {
      await usage.updateReminder(await parseBody(c, usageReminderSchema));
      return c.json({ ok: true });
    });
}
