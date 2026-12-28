/**
 * 网页与只读工具共用当前回复和各模块的待处理摘要。网页按登录成员过滤，工具还要核对 Bot 的资格、
 * 活跃任务和全部输入来源。查询期间可能插话或退群，结果交给模型前再核对一次。
 */
import type { Briefing } from "@minibot/protocol/api";
import type { Db } from "#core/db/client.ts";
import { AppError } from "#core/errors.ts";
import type { CallSource, Hub } from "#core/hub/hub.ts";
import type { LiveRuns } from "#features/chats/live-runs.ts";
import type { ConnectionsService } from "#features/connections/connections.service.ts";
import {
  FAILURE_WINDOW,
  type Outstanding,
  presentBriefing,
  presentTeamBrief,
} from "./briefing.presenter.ts";
import {
  briefingChats,
  briefingInputs,
  briefingRuns,
  internalMessages,
} from "./briefing.repository.ts";

type Dependencies = {
  db: Db;
  hub: Pick<Hub, "acceptsWork">;
  live: Pick<LiveRuns, "get" | "run" | "settled">;
  connections: Pick<ConnectionsService, "list">;
  defaultTimezone(): Promise<string>;
  now?: () => number;
  outstandingRoutines(): Promise<Outstanding<"routine">[]>;
  outstandingDrafts(): Promise<Outstanding<"draft">[]>;
  reachedReminders(timezone: string, asOf: number): Promise<NonNullable<Briefing["usageAlerts"]>>;
};

const denied = () => new AppError("conflict", "当前任务不能读取团队简报。");

/** 网页以成员身份调用 list，工具只能传入 hub 确认过的任务来源。 */
export type BriefingService = ReturnType<typeof createBriefingService>;

/** 每次按请求时的团队时区和业务状态重算，不创建例行任务，也不运行模型。 */
export function createBriefingService(deps: Dependencies) {
  const { db, live, hub } = deps;
  async function scope(memberId?: string, botId?: string) {
    const rows = await briefingChats(db, memberId, botId);
    return new Map(rows.map((chat) => [chat.id, chat]));
  }

  async function access(source: CallSource) {
    const run = live.get(source.jobId);
    const origin = run?.origin;
    if (
      !run?.triggerId ||
      run.endedAt ||
      source.signal?.aborted ||
      !hub.acceptsWork(source.jobId) ||
      run.botId !== source.botId ||
      run.machineId !== source.machineId ||
      run.job.sessionId !== source.sessionId ||
      run.job.independent ||
      !(
        origin?.kind === "member" ||
        (origin?.kind === "routine" && (origin.via === "schedule" || origin.via === "manual"))
      )
    )
      throw denied();

    const [inputs, chats] = await Promise.all([
      briefingInputs(db, source),
      scope(origin.kind === "member" ? origin.memberId : undefined, source.botId),
    ]);
    const here = chats.get(run.chatId);
    if (
      !here ||
      (here.botId !== null && here.botId !== source.botId) ||
      !inputs.some((item) => item.initial && item.messageId === run.triggerId) ||
      !inputs.every((item) => {
        if (item.external || item.chatId !== run.chatId || item.inputChatId !== run.chatId)
          return false;
        if (item.initial && item.messageId !== run.triggerId) return false;
        if (origin.kind === "member")
          return (
            item.origin?.kind === "member" &&
            item.origin.memberId === origin.memberId &&
            item.authorKind === "member" &&
            item.memberId === origin.memberId
          );
        return (
          item.origin?.kind === "routine" &&
          item.origin.routineId === origin.routineId &&
          item.origin.revision === origin.revision &&
          item.origin.via === origin.via &&
          item.authorKind === "routine" &&
          item.authorId === source.botId &&
          item.routineId === origin.routineId &&
          item.via === origin.via &&
          item.fireId !== null &&
          item.fireId === run.fireId
        );
      }) ||
      live.get(run.id) !== run ||
      run.endedAt ||
      run.origin !== origin ||
      !hub.acceptsWork(run.id)
    )
      throw denied();
    return chats;
  }

  async function collect(
    chats: Awaited<ReturnType<typeof scope>>,
    callerId?: string,
  ): Promise<Briefing> {
    await live.settled();
    const asOf = (deps.now ?? Date.now)();
    const [timezone, replies, routines, drafts, connections] = await Promise.all([
      deps.defaultTimezone(),
      briefingRuns(
        db,
        [...chats.keys()],
        new Date(asOf - FAILURE_WINDOW),
        new Date(asOf),
        !!callerId,
      ),
      deps.outstandingRoutines(),
      deps.outstandingDrafts(),
      deps.connections.list(),
    ]);
    const internal = callerId
      ? await internalMessages(db, [
          ...routines.flatMap((item) => (item.messageId ? [item.messageId] : [])),
          ...drafts.map((item) => item.messageId),
          ...connections.flatMap((item) => (item.card ? [item.card.messageId] : [])),
        ])
      : undefined;
    return presentBriefing({
      asOf,
      timezone,
      chats,
      routines,
      drafts,
      connections,
      internal,
      replies: replies.filter((row) => row.id !== callerId),
      current(id) {
        const run = live.get(id);
        return run && live.run(run);
      },
    });
  }

  return {
    async list(memberId: string) {
      const result = await collect(await scope(memberId));
      const alerts = await deps.reachedReminders(result.timezone, result.asOf);
      if (alerts.length) result.usageAlerts = alerts;
      return result;
    },
    async read(source: CallSource): Promise<string> {
      const original = await access(source);
      const briefing = await collect(original, source.jobId);
      const current = await access(source);
      for (const id of original.keys()) if (!current.has(id)) throw denied();
      return presentTeamBrief(briefing, current);
    },
  };
}
