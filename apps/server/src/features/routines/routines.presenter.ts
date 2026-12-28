/**
 * 把 `routines` 表的一行转成接口里的 `Routine`。网页的列表、启用停用的响应和 Bot 的 `routine` 工具结果都用它。
 */
import type { Routine, RoutineOccurrence } from "@minibot/protocol/api";
import type { OccurrenceRow } from "./history.repository.ts";
import type { RoutineRow } from "./routines.repository.ts";
import { cronText } from "./schedule.ts";

/**
 * 把一行例行任务转成接口里的 `Routine`。`Date` 在这里转成毫秒。没写时区的，`schedule.timezone` 是团队默认时区；
 * 创建时没给 cron 的中文说法的，按 `cronText` 现算。
 * @param extra `timezone` 是团队默认时区；`base` 是拼 webhook 链接用的 server 地址（结尾不带 `/`）
 */
export function presentRoutine(
  row: RoutineRow & Pick<Routine, "watchState" | "missedOnce">,
  extra: { timezone: string; base: string },
): Routine {
  const zone = row.timezone ?? extra.timezone;
  return {
    id: row.id,
    revision: row.revision,
    botId: row.botId,
    name: row.name,
    instruction: row.instruction,
    ...(row.watch && { watch: row.watch }),
    ...(row.watchState && { watchState: row.watchState }),
    ...(row.missedOnce && { missedOnce: row.missedOnce }),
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
    chatId: row.channelId,
    enabled: row.enabled,
    ...(row.nextAt && { nextAt: row.nextAt.getTime() }),
    ...(row.lastAt && { lastAt: row.lastAt.getTime() }),
    ...(row.lastStatus && { lastStatus: row.lastStatus }),
    count: row.count,
  };
}

/** 发生记录以当时的任务名称和时区显示，关联的消息编号供网页定位原文。 */
export function presentOccurrence(
  row: OccurrenceRow,
  links: Pick<RoutineOccurrence, "messageId" | "replyIds" | "steers"> | undefined,
  makeupBlocked?: string,
): RoutineOccurrence {
  return {
    id: row.id,
    routineId: row.routineId,
    botId: row.botId,
    chatId: row.channelId,
    name: row.name,
    revision: row.revision,
    instruction: row.instruction,
    timezone: row.timezone,
    via: row.via,
    status: row.status,
    ...(row.scheduledAt && { scheduledAt: row.scheduledAt.getTime() }),
    ...(row.missedThrough && { missedThrough: row.missedThrough.getTime() }),
    ...(row.startedAt && { startedAt: row.startedAt.getTime() }),
    ...(row.endedAt && { endedAt: row.endedAt.getTime() }),
    ...(row.reason && { reason: row.reason }),
    ...(row.fireId && { fireId: row.fireId }),
    ...(links?.messageId && { messageId: links.messageId }),
    replyIds: links?.replyIds ?? [],
    ...(links?.steers && { steers: links.steers }),
    ...(makeupBlocked && { makeupBlocked }),
  };
}
