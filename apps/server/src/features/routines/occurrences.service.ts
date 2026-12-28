/**
 * 调度器在派发前登记真实触发，在最后一个 Bot 结束后结算。重启时先核对上次没有收尾的任务，
 * 再从旧计划识别漏跑。写入和推进计划共用事务，进程在派发期间退出也不会重放相同计划。
 */
import { isDeepStrictEqual } from "node:util";
import type { Db, Executor } from "#core/db/client.ts";
import { AppError } from "#core/errors.ts";
import { currentRoutineMentions } from "#features/chats/chats.service.ts";
import {
  claimMissed,
  endOccurrence,
  fireResults,
  insertOccurrence,
  type OccurrenceRow,
  steeringResults,
  unfinishedOccurrences,
} from "./history.repository.ts";
import {
  bindLegacyMentions,
  deleteFiredOnce,
  failRunning,
  lockRoutine,
  markFired,
  type RoutineRow,
  setLastStatus,
  setNextAt,
} from "./routines.repository.ts";
import { missedPlan, nextPlan } from "./schedule.ts";
import type { Via } from "./scheduler.service.ts";
import type { WatchNotice } from "./watch.ts";

type Result = Exclude<OccurrenceRow["status"], "running" | "missed">;
type Registration = {
  via: Via;
  fireId: string;
  timezone: string;
  scheduledAt?: Date | undefined;
  missed?: OccurrenceRow | undefined;
  watchFailure: string | undefined;
  commit: WatchNotice["commit"];
};

function snapshot(row: RoutineRow) {
  return {
    botId: row.botId,
    channelId: row.channelId,
    routineId: row.id,
    revision: row.revision,
    name: row.name,
    instruction: row.instruction,
  };
}

const INTERRUPTED = "服务重启时任务中断。请先核对原对话里的执行结果。";
const DUPLICATE = "这条记录已经补跑过了，请查看执行记录";
const STALE_WATCH = new Error("监控检查已失效");

/** 只比较显式点名的对象。查看漏跑和领取时均要核对，避免群内另一位同名 Bot 替人接单。 */
export async function mentionProblem(db: Executor, row: RoutineRow) {
  if (!row.mentionBotIds || !row.instruction.includes("@")) return;
  const actual = await currentRoutineMentions(db, row.channelId, row.instruction);
  if (!isDeepStrictEqual(actual, row.mentionBotIds))
    return "指令中点名的 Bot 已变更，请核对群聊名单和指令";
}

function steerProblem(receipts: Awaited<ReturnType<typeof steeringResults>>, expected: number) {
  if (receipts.length < expected) return "无法核对部分插话是否已应用，请查看原对话";
  const ignored = receipts.find((r) => r.delivery !== "applied");
  if (ignored) return `「${ignored.name}」没有应用这条插话，请核对原任务`;
  const incomplete = receipts.find((r) => r.status !== "succeeded");
  if (incomplete) return `「${incomplete.name}」已应用插话，但原任务没有全部完成`;
}

async function recordMissed(tx: Executor, row: RoutineRow, timezone: string, now: number) {
  const missed = missedPlan(row, timezone, now);
  if (missed)
    await insertOccurrence(tx, {
      ...snapshot(row),
      ...missed,
      via: "schedule",
      status: "missed",
    });
}

/** 有一个 Bot 失败时沿用原来的失败判断，其余状态要等所有新任务结束后再决定。 */
export function overallStatus(statuses: ReadonlySet<Result>): Result {
  if (statuses.has("interrupted")) return "interrupted";
  if (statuses.has("failed")) return "failed";
  if (statuses.has("cancelled")) return "cancelled";
  if (statuses.has("partial")) return "partial";
  return "succeeded";
}

/** 创建负责发生记录生命周期的服务。时钟与定时器共用，测试时不会混入数据库所在机器的时间。 */
export function createOccurrenceLog(db: Db, now: () => number) {
  async function finish(
    fireId: string,
    status: Result,
    endedAt: Date,
    reason?: string,
    remove?: { id: string; revision: number },
    steered = 0,
  ) {
    if (steered > 0 && (status === "succeeded" || status === "partial")) {
      const problem = steerProblem(await steeringResults(db, [fireId]), steered);
      if (problem) {
        status = "partial";
        reason ??= problem;
      }
    }
    if (!reason && (status === "failed" || status === "partial")) {
      const results = await fireResults(db, fireId);
      reason =
        results.find((result) => result.status === status && result.error)?.error ??
        results.find((result) => !result.status && result.notice)?.notice ??
        (status === "partial" ? "任务只完成了一部分，请查看原对话" : "任务执行失败，请查看原对话");
    }
    return db.transaction(async (tx) => {
      const botId = await endOccurrence(tx, fireId, status, endedAt, reason ?? null);
      if (!botId) return;
      await setLastStatus(tx, fireId, status === "interrupted" ? "failed" : status);
      if (remove) await deleteFiredOnce(tx, remove.id, remove.revision);
      return botId;
    });
  }

  return {
    finish,

    /** 在派发前锁住当前定义。补跑先领取原记录，不再新增一条，也不修改下次到点时间。 */
    async register(row: RoutineRow, fire: Registration) {
      return db
        .transaction(async (tx) => {
          const current = await lockRoutine(tx, row.id);
          if (!current || current.revision !== row.revision || current.enabled !== row.enabled) {
            if (fire.via === "schedule") return false;
            throw new AppError("conflict", "例行任务已修改或删除，请刷新后重试");
          }
          if (
            fire.scheduledAt &&
            (!current.enabled || current.nextAt?.getTime() !== fire.scheduledAt.getTime())
          )
            return false;
          if (fire.via === "manual" && !fire.watchFailure) {
            const reason = await mentionProblem(tx, current);
            if (reason) throw new AppError("conflict", reason);
          }
          const at = new Date(now());
          if (fire.missed) {
            if (
              current.revision !== fire.missed.revision ||
              current.channelId !== fire.missed.channelId ||
              current.botId !== fire.missed.botId ||
              current.id !== fire.missed.routineId
            )
              throw new AppError("conflict", "例行任务已修改，不能按旧版本补跑");
            if (!(await claimMissed(tx, fire.missed, fire.fireId, at)))
              throw new AppError("conflict", DUPLICATE);
          } else {
            const inserted = await insertOccurrence(tx, {
              ...snapshot(current),
              timezone: fire.timezone,
              via: fire.via,
              status: "running",
              startedAt: at,
              scheduledAt: fire.scheduledAt ?? null,
              fireId: fire.fireId,
              watchFailure: !!fire.watchFailure,
              reason: fire.watchFailure ?? null,
            });
            if (!inserted) return false;
          }
          // 只有拿到本次触发后才消费来源的游标。被其他检查取代时连同暂存的发生记录一起回滚。
          if (fire.commit && !(await fire.commit(tx))) throw STALE_WATCH;
          const due = fire.scheduledAt?.getTime();
          if (current.cron && due !== undefined && at.getTime() >= due + 60_000) {
            const firstAfter = nextPlan(current, fire.timezone, due);
            await recordMissed(tx, { ...current, ...firstAfter }, fire.timezone, at.getTime());
          }
          const plan =
            due === undefined
              ? undefined
              : nextPlan(current, fire.timezone, Math.max(at.getTime(), due));
          await markFired(tx, row.id, { at, fireId: fire.fireId }, plan);
          return true;
        })
        .catch((error: unknown) => {
          if (error === STALE_WATCH) return false;
          throw error;
        });
    },

    /** 重启时按已保存的实际结果收尾。没有完整结果的视为中断，即使没有触发消息也不重新执行。 */
    async recover() {
      await failRunning(db);
      for (const row of await unfinishedOccurrences(db)) {
        if (!row.fireId) continue;
        const [results, steers] = await Promise.all([
          fireResults(db, row.fireId),
          steeringResults(db, [row.fireId]),
        ]);
        const statuses = new Set<Result>();
        const problem = steerProblem(steers, steers.length);
        if (problem) statuses.add("partial");
        if (row.watchFailure) statuses.add("failed");
        if (!results.length) statuses.add("interrupted");
        for (const result of results) {
          if (result.status === "running" || result.error === "server 重启，任务中断")
            statuses.add("interrupted");
          else statuses.add(result.status ?? "failed");
        }
        const status = overallStatus(statuses);
        const ended = [...results, ...steers].flatMap((result) =>
          result.endedAt ? [result.endedAt.getTime()] : [],
        );
        const at = status === "interrupted" || !ended.length ? now() : Math.max(...ended);
        await finish(
          row.fireId,
          status,
          new Date(at),
          status === "interrupted"
            ? INTERRUPTED
            : (row.reason ?? (status === "partial" ? problem : undefined)),
        );
      }
    },

    /** 旧计划和新计划之间最多登记一段漏跑。过期的一次性任务自动停用，只保留手动操作。 */
    async restore(id: string, timezone: string, paused: boolean, firedAt?: number) {
      return db.transaction(async (tx) => {
        const row = await lockRoutine(tx, id);
        if (!row) return;
        if (row.mentionBotIds === null)
          await bindLegacyMentions(
            tx,
            id,
            await currentRoutineMentions(tx, row.channelId, row.instruction),
          );
        const at = Math.max(now(), firedAt ?? -Infinity);
        if (!paused) {
          // 静默检查没有发生记录，原计划仍指向刚检查的这一刻。只登记它之后跨过的周期。
          const old =
            firedAt !== undefined && row.nextAt?.getTime() === firedAt
              ? { ...row, ...nextPlan(row, timezone, firedAt) }
              : row;
          await recordMissed(tx, old, timezone, at);
        }
        const expired = !!row.onceAt && row.onceAt.getTime() <= at && row.enabled;
        const plan = nextPlan(row, timezone, at);
        if (
          expired ||
          row.nextAt?.getTime() !== plan.nextAt?.getTime() ||
          row.nextRevision !== plan.nextRevision ||
          row.nextTimezone !== plan.nextTimezone
        )
          await setNextAt(tx, row, plan, expired);
        return plan.nextAt?.getTime();
      });
    },
  };
}
