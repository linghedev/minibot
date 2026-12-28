/**
 * 发生记录与触发消息通过 fireId 关联。计数和领取在同一个事务内写入，只有拿到记录的一方才可以派发。
 * 顺序由时间和数据库分配的序号共同决定，使用相同时间的两次触发也可以分开翻页。
 */
import { and, asc, desc, eq, inArray, isNotNull, isNull, lte, sql } from "drizzle-orm";
import { alias } from "drizzle-orm/pg-core";
import type { Executor } from "#core/db/client.ts";
import {
  bots,
  channels,
  chatMembers,
  imInputs,
  messages,
  routineOccurrences as history,
  routines,
  runs,
} from "#core/db/schema/index.ts";

/** 一次触发或一段错过的计划。 */
export type OccurrenceRow = typeof history.$inferSelect;

/** 登记一次计划或触发。已由同一版本的相同计划时间登记过时返回 false。 */
export async function insertOccurrence(db: Executor, values: typeof history.$inferInsert) {
  const rows = await db
    .insert(history)
    .values(values)
    .onConflictDoNothing({
      target: [history.routineId, history.revision, history.scheduledAt],
    })
    .returning({ id: history.id });
  return rows.length > 0;
}

/** 通过稳定的发生记录编号读取，定义删除后仍可查。 */
export async function findOccurrence(db: Executor, id: string) {
  const [row] = await db.select().from(history).where(eq(history.id, id));
  return row;
}

/** 领取时只允许未派发过的原记录从错过变成执行中，避免并发请求改写另一个窗口的结果。 */
export async function claimMissed(
  db: Executor,
  occurrence: OccurrenceRow,
  fireId: string,
  startedAt: Date,
) {
  const rows = await db
    .update(history)
    .set({ via: "makeup", fireId, startedAt, status: "running", reason: null })
    .where(
      and(
        eq(history.id, occurrence.id),
        eq(history.routineId, occurrence.routineId),
        eq(history.revision, occurrence.revision),
        eq(history.status, "missed"),
        isNull(history.fireId),
      ),
    )
    .returning({ id: history.id });
  return rows.length > 0;
}

/** 只结束还在执行的记录。重启后迟到的回调不能覆盖中断状态。 */
export async function endOccurrence(
  db: Executor,
  fireId: string,
  status: Exclude<OccurrenceRow["status"], "running" | "missed">,
  endedAt: Date,
  reason: string | null,
) {
  const [row] = await db
    .update(history)
    .set({ status, endedAt, reason })
    .where(and(eq(history.fireId, fireId), eq(history.status, "running")))
    .returning({ botId: history.botId });
  return row?.botId;
}

/** 当前版本恢复读取时也解除旧版本的读取失败。保留执行历史和其他未解决的任务失败。 */
export async function resolveWatchFailures(db: Executor, id: string, revision: number, now: Date) {
  await db
    .update(history)
    .set({ resolvedAt: now })
    .where(
      and(
        eq(history.routineId, id),
        lte(history.revision, revision),
        eq(history.watchFailure, true),
        isNull(history.resolvedAt),
      ),
    );
}

/** 上一进程来不及写入最终状态的触发，含定义已自动删除的一次性任务。 */
export function unfinishedOccurrences(db: Executor) {
  return db.select().from(history).where(eq(history.status, "running"));
}

/** 一次触发已落库的实际结果。按消息中的触发标记查，兼顾直接回复和未派发提示。 */
export function fireResults(db: Executor, fireId: string) {
  return db
    .select({
      status: runs.status,
      error: runs.error,
      endedAt: runs.endedAt,
      notice: sql<
        string | null
      >`case when ${messages.parts}->0->>'kind' = 'notice' then ${messages.parts}->0->>'text' end`,
    })
    .from(messages)
    .leftJoin(runs, eq(messages.runId, runs.id))
    .where(and(eq(messages.fireId, fireId), eq(messages.authorKind, "bot")))
    .orderBy(asc(messages.createdAt), asc(messages.id));
}

/** 按原计划时间或手动、webhook 的实际触发时间倒序。补跑不改变原计划在各页的位置。 */
export function listHistory(
  db: Executor,
  botId: string,
  query: {
    before?: OccurrenceRow | undefined;
    limit: number;
    routineId?: string | undefined;
    occurrence?: string | undefined;
  },
) {
  const at = sql`coalesce(${history.scheduledAt}, ${history.startedAt})`;
  const cursor = query.before;
  return db
    .select()
    .from(history)
    .where(
      and(
        eq(history.botId, botId),
        query.routineId ? eq(history.routineId, query.routineId) : undefined,
        query.occurrence ? eq(history.id, query.occurrence) : undefined,
        cursor
          ? sql`(${at}, ${history.position}) < (${(cursor.scheduledAt ?? cursor.startedAt)!.toISOString()}::timestamptz, ${cursor.position})`
          : undefined,
      ),
    )
    .orderBy(desc(at), desc(history.position))
    .limit(query.limit);
}

/** 一页记录关联的原始指令和回复编号，消息正文留在对话里。 */
export function historyMessages(db: Executor, fireIds: string[]) {
  return db
    .select({ fireId: messages.fireId, kind: messages.authorKind, id: messages.id })
    .from(messages)
    .where(inArray(messages.fireId, fireIds))
    .orderBy(asc(messages.createdAt), asc(messages.id));
}

/** 插话沿用另一条回复，不能按回复的 fireId 查。按本次指令和已登记的输入查应用回执、原任务及其回复。 */
export function steeringResults(db: Executor, fireIds: string[]) {
  const reply = alias(messages, "steer_reply");
  return db
    .select({
      fireId: messages.fireId,
      runId: runs.id,
      botId: runs.botId,
      name: bots.name,
      status: runs.status,
      endedAt: runs.endedAt,
      delivery: imInputs.delivery,
      replyId: reply.id,
    })
    .from(messages)
    .innerJoin(imInputs, eq(imInputs.messageId, messages.id))
    .innerJoin(runs, and(eq(runs.id, imInputs.runId), eq(runs.channelId, messages.channelId)))
    .innerJoin(bots, eq(bots.id, runs.botId))
    .leftJoin(reply, eq(reply.runId, runs.id))
    .where(
      and(
        inArray(messages.fireId, fireIds),
        eq(messages.authorKind, "routine"),
        isNotNull(imInputs.delivery),
      ),
    )
    .orderBy(asc(runs.id));
}

/** 已收紧成员范围的目标群聊中，哪些不再允许这位 Bot 执行。 */
export async function excludedChats(db: Executor, botId: string, chatIds: string[]) {
  const rows = await db
    .select({ id: channels.id })
    .from(channels)
    .leftJoin(
      chatMembers,
      and(eq(chatMembers.channelId, channels.id), eq(chatMembers.botId, botId)),
    )
    .where(
      and(
        inArray(channels.id, chatIds),
        isNull(channels.botId),
        eq(channels.restrictBots, true),
        isNull(chatMembers.botId),
      ),
    );
  return new Set(rows.map((row) => row.id));
}

/** 只列当前版本仍然存在的漏跑。一次性任务在启动时会自动停用，依然可以手动补跑。 */
export function outstandingMisses(db: Executor) {
  return db
    .select({
      id: history.id,
      routineId: history.routineId,
      name: history.name,
      botId: history.botId,
      chatId: history.channelId,
      at: history.scheduledAt,
    })
    .from(history)
    .innerJoin(
      routines,
      and(eq(routines.id, history.routineId), eq(routines.revision, history.revision)),
    )
    .where(and(eq(history.status, "missed"), isNull(routines.watch)));
}

/** 每项任务只取最近一次有结果的触发。成功会覆盖旧失败，仍在执行的尝试不能提前消除失败。 */
export function latestResults(db: Executor) {
  const latest = db
    .selectDistinctOn([history.routineId], {
      id: history.id,
      routineId: history.routineId,
      name: history.name,
      botId: history.botId,
      chatId: history.channelId,
      at: history.startedAt,
      status: history.status,
      fireId: history.fireId,
      resolvedAt: history.resolvedAt,
    })
    .from(history)
    .where(inArray(history.status, ["failed", "interrupted", "partial", "succeeded", "cancelled"]))
    .orderBy(history.routineId, desc(history.startedAt), desc(history.position))
    .as("latest");
  // 简报只需要未解决的少量原文编号，避免给整张历史表逐条找消息。
  return db
    .select({
      id: latest.id,
      routineId: latest.routineId,
      name: latest.name,
      botId: latest.botId,
      chatId: latest.chatId,
      at: latest.at,
      status: latest.status,
      messageId: messages.id,
    })
    .from(latest)
    .leftJoin(messages, and(eq(messages.fireId, latest.fireId), eq(messages.authorKind, "routine")))
    .where(
      and(isNull(latest.resolvedAt), inArray(latest.status, ["failed", "interrupted", "partial"])),
    );
}
