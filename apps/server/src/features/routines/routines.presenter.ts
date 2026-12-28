/**
 * 把 `routines` 表的一行转成接口里的 `Routine`。网页的列表、启用停用的响应和 Bot 的 `routine` 工具结果都用它。
 */
import type { Routine } from "@minibot/protocol/api";
import type { RoutineRow, HookEventRow } from "./routines.repository.ts";
import { cronText } from "./schedule.ts";

/**
 * 把一行例行任务转成接口里的 `Routine`。`Date` 在这里转成毫秒。没写时区的，`schedule.timezone` 是团队默认时区；
 * 创建时没给 cron 的中文说法的，按 `cronText` 现算。
 * @param extra `timezone` 是团队默认时区；`base` 是拼 webhook 链接用的 server 地址（结尾不带 `/`）
 */
export function presentRoutine(
  row: RoutineRow,
  extra: { timezone: string; base: string },
): Routine {
  const zone = row.timezone ?? extra.timezone;
  return {
    id: row.id,
    revision: row.revision,
    botId: row.botId,
    name: row.name,
    instruction: row.instruction,
    ...(row.cron
      ? {
          schedule: {
            kind: "cron",
            cron: row.cron,
            text: row.cronText ?? cronText(row.cron),
            timezone: zone,
          },
        }
      : row.onceAt
        ? { schedule: { kind: "once", at: row.onceAt.getTime(), timezone: zone } }
        : {}),
    ...(row.webhookToken && { webhook: `${extra.base}/hook/${row.webhookToken}` }),
    ...(row.hookFilter && { filter: row.hookFilter }),
    chatId: row.channelId,
    enabled: row.enabled,
    ...(row.nextAt && { nextAt: row.nextAt.getTime() }),
    ...(row.lastAt && { lastAt: row.lastAt.getTime() }),
    ...(row.lastStatus && { lastStatus: row.lastStatus }),
    count: row.count,
  };
}

/** 历史只返回原始请求和处理结果，不包含调用凭证。 */
export function presentHookEvent(row: HookEventRow) {
  const { id, request, status, reply, replayOf, createdAt } = row;
  return { id, request, status, reply, replayOf, createdAt: createdAt.getTime() };
}
