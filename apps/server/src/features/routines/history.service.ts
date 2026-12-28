/**
 * Bot 的例行任务历史和简报。读取历史与实际补跑时分别检查当前定义和授权，实际领取由调度器在事务中完成。
 * 补跑用手动触发的身份，不能沿用定时任务的设备许可。
 */
import type {
  Routine,
  RoutineHistoryPage,
  RoutineHistoryQuery,
  RoutineOccurrence,
} from "@minibot/protocol/api";
import { AppError } from "#core/errors.ts";
import {
  excludedChats,
  findOccurrence,
  historyMessages,
  latestResults,
  listHistory,
  type OccurrenceRow,
  outstandingMisses,
  steeringResults,
} from "./history.repository.ts";
import { mentionProblem } from "./occurrences.service.ts";
import { presentOccurrence, presentRoutine } from "./routines.presenter.ts";
import { botExists, listBotRoutines } from "./routines.repository.ts";
import type { RoutinesServiceDeps } from "./routines.service.ts";

/** 简报按发生记录定位漏跑，失败若有原消息则可直接打开。 */
type OutstandingRoutine = {
  id: string;
  botId: string;
  chatId: string;
  routineId: string;
  name: string;
  at: number;
  status: "missed" | "failed" | "partial";
  messageId?: string;
};

function blocked(row: OccurrenceRow, routine: Routine | undefined, excluded: boolean) {
  if (row.status !== "missed" || row.fireId)
    return row.via === "makeup" ? "这条记录已经补跑过了，请查看执行记录" : "只能补跑错过的计划";
  if (!routine) return "例行任务已删除，不能补跑";
  // 启动时自动停用的过期一次性任务保留原版本。成员手动启停会换版。
  const once =
    routine.schedule?.kind === "once" && routine.schedule.at === row.scheduledAt?.getTime();
  if (!routine.enabled && !once) return "例行任务已停用，不能补跑";
  if (routine.revision !== row.revision || routine.chatId !== row.channelId)
    return "例行任务已修改，不能按旧版本补跑";
  if (excluded) return "例行任务所属 Bot 已不在这个群聊里，不能补跑";
  if (routine.watch) return "无法还原当时的监控数据，可以立即检查当前状态";
  if (routine.document?.paused) return "关联文档已移入回收站或被删除，不能补跑";
  if (!once && (routine.schedule?.kind !== "cron" || routine.schedule.timezone !== row.timezone))
    return "原定时计划已失效，不能补跑";
  const devices = routine.devices?.filter((d) => d.via !== "webhook") ?? [];
  if (devices.some((device) => device.status === "unknown"))
    return "设备上次操作的结果尚未确认，请先核对执行记录";
  if (devices.some((device) => device.status === "missing"))
    return "设备授权已失效或缺少授权，请设备所有者重新核对";
  if (devices.some((device) => device.status === "offline")) return "设备离线，请在设备上线后补跑";
  if (devices.length && !devices.some((device) => device.via === "manual"))
    return "补跑需要手动触发的设备授权，请设备所有者先授权";
  return undefined;
}

/** 提供按 Bot 查询的历史、按发生记录领取的补跑，以及跨 Bot 的待处理摘要。 */
export function createRoutineHistory(
  deps: Pick<RoutinesServiceDeps, "db" | "scheduler" | "summarizeDevices" | "defaultTimezone">,
) {
  const { db, scheduler } = deps;
  async function blockers(botId: string, rows: OccurrenceRow[]) {
    const problems = new Map<string, string>();
    if (!rows.length) return problems;
    const ids = new Set(rows.map((row) => row.routineId));
    const [current, timezone, excluded] = await Promise.all([
      listBotRoutines(db, botId),
      deps.defaultTimezone(),
      excludedChats(
        db,
        botId,
        rows.map((row) => row.channelId),
      ),
    ]);
    const definitions = current
      .filter((row) => ids.has(row.id))
      .map((row) => ({
        ...presentRoutine(row, { timezone, base: "" }),
        ...(row.document && { document: row.document }),
      }));
    await deps.summarizeDevices?.(botId, definitions);
    const byId = new Map(definitions.map((definition) => [definition.id, definition]));
    const changed = new Map<string, string>();
    for (const routine of current) {
      if (!ids.has(routine.id)) continue;
      const reason = await mentionProblem(db, routine);
      if (reason) changed.set(routine.id, reason);
    }
    for (const row of rows) {
      const reason =
        blocked(row, byId.get(row.routineId), excluded.has(row.channelId)) ??
        changed.get(row.routineId);
      if (reason) problems.set(row.id, reason);
    }
    return problems;
  }

  return {
    /** 查询一页历史。拒绝从其他 Bot 或其他任务借来的翻页编号。 */
    async history(botId: string, query: RoutineHistoryQuery = {}): Promise<RoutineHistoryPage> {
      if (!(await botExists(db, botId))) throw new AppError("not-found", "没有这个 Bot");
      const before = query.before ? await findOccurrence(db, query.before) : undefined;
      if (
        query.before &&
        (!before ||
          before.botId !== botId ||
          (query.routineId && before.routineId !== query.routineId))
      )
        throw new AppError("invalid", "找不到这条例行任务记录，无法继续翻页");
      const limit = query.limit ?? 20;
      const history = await listHistory(db, botId, { ...query, before, limit: limit + 1 });
      const rows = history.slice(0, limit);
      const fireIds = rows.flatMap((row) => (row.fireId ? [row.fireId] : []));
      const [messages, steers, problems] = await Promise.all([
        fireIds.length ? historyMessages(db, fireIds) : [],
        fireIds.length ? steeringResults(db, fireIds) : [],
        blockers(
          botId,
          rows.filter((row) => row.status === "missed"),
        ),
      ]);
      type Links = Pick<RoutineOccurrence, "messageId" | "replyIds" | "steers">;
      const links = new Map<string, Links>();
      for (const message of messages) {
        if (!message.fireId) continue;
        const entry: Links = links.get(message.fireId) ?? { replyIds: [] };
        if (message.kind === "routine") entry.messageId = message.id;
        if (message.kind === "bot") entry.replyIds.push(message.id);
        links.set(message.fireId, entry);
      }
      for (const { fireId, delivery, status, botId: target, name, replyId } of steers) {
        if (!fireId || !delivery) continue;
        const entry: Links = links.get(fireId) ?? { replyIds: [] };
        (entry.steers ??= []).push({
          botId: target,
          name,
          delivery,
          status,
          ...(replyId && { replyId }),
        });
        links.set(fireId, entry);
      }
      return {
        items: rows.map((row) =>
          presentOccurrence(row, links.get(row.fireId ?? ""), problems.get(row.id)),
        ),
        hasMore: history.length > limit,
      };
    },

    /** 只接受记录编号，不能从网页指定新的指令、版本或接收人。 */
    async makeup(id: string): Promise<string> {
      const row = await findOccurrence(db, id);
      if (!row) throw new AppError("not-found", "没有这条例行任务记录");
      return scheduler.makeup(row, async () => {
        const reason = (await blockers(row.botId, [row])).get(id);
        if (reason) throw new AppError("conflict", reason);
      });
    },

    /** 仍在等待补跑的计划和每项任务最近一次未解决的失败。简报把进程中断归在失败下。 */
    async outstanding(): Promise<OutstandingRoutine[]> {
      const [missed, latest] = await Promise.all([outstandingMisses(db), latestResults(db)]);
      const items: OutstandingRoutine[] = [];
      for (const { at, ...row } of missed)
        if (at) items.push({ ...row, at: at.getTime(), status: "missed" });
      for (const { at, status, messageId, ...row } of latest) {
        if (!at) continue;
        items.push({
          ...row,
          at: at.getTime(),
          status: status === "partial" ? "partial" : "failed",
          ...(messageId && { messageId }),
        });
      }
      return items.toSorted((a, b) => b.at - a.at);
    },

    /** 成员明确要求检查一次监控，不改变下次检查的时间。 */
    check: scheduler.check,
  };
}
