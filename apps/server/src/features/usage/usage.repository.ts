/**
 * 按任务的开始时间、接话判断的记录时间汇总用量。数据库按团队时区截取自然日、周或月的起点，
 * 按例行任务的触发编号找发生记录，旧数据再查指令。重试替换了原回复也能保留两次执行。
 */
import { randomUUID } from "node:crypto";
import type { TextUsage } from "#core/llm/short-text.ts";
import { and, count, desc, eq, inArray, isNotNull, isNull, or, sql, sum } from "drizzle-orm";
import type { AnyPgColumn } from "drizzle-orm/pg-core";
import type { UsageQuery, UsageReminder } from "@minibot/protocol/api";
import { type Executor, pgErrorCode } from "#core/db/client.ts";
import {
  archivedRunUsage as archived,
  bots,
  botUsageReminders,
  channels,
  messages,
  routineOccurrences,
  routines,
  runs,
  selectionUsage,
} from "#core/db/schema/index.ts";
import { AppError } from "#core/errors.ts";

/** 一条接话判断只记模型与用量，时间由数据库填写。 */
export type SelectionInput = Omit<typeof selectionUsage.$inferSelect, "createdAt">;

/** 并发写入和重启后重放都保留第一次记录的时间、模型和用量。 */
export async function insertSelection(
  db: Executor,
  input: SelectionInput,
  at?: Date,
): Promise<void> {
  await db
    .insert(selectionUsage)
    .values({ ...input, createdAt: at })
    .onConflictDoNothing();
}

/** 共创建议不创建聊天任务。直接保留每次模型调用的计量，不保存选区、建议和文档标识。 */
export async function recordSuggestion(
  db: Executor,
  botId: string,
  modelRef: string,
  startedAt: Date,
  usage: TextUsage,
) {
  await db
    .insert(archived)
    .values({ runId: "suggest:" + randomUUID(), botId, modelRef, startedAt, ...usage });
}

type Window = UsageQuery & { timezone: string; at: Date | undefined };

function inPeriod(column: AnyPgColumn, { period, timezone, at }: Window) {
  const unit = period === "today" ? "day" : period;
  const now = at ? sql`${at.toISOString()}::timestamptz` : sql`now()`;
  return sql`${column} between date_trunc(${unit}, ${now}, ${timezone}) and ${now}`;
}

type Tokens = Record<"input" | "output" | "cacheRead" | "cacheWrite", AnyPgColumn>;

function aggregate(columns: Tokens) {
  return {
    totals: {
      count: count(),
      input: sum(columns.input).mapWith(Number),
      output: sum(columns.output).mapWith(Number),
      cacheRead: sum(columns.cacheRead).mapWith(Number),
      cacheWrite: sum(columns.cacheWrite).mapWith(Number),
    },
    // 单价可能只缺了一项。把实际用到这一项的记录分开，避免它们影响其他记录的估算。
    used: [columns.input, columns.output, columns.cacheRead, columns.cacheWrite].map(
      (column) => sql`${column} > 0`,
    ),
  };
}

// 发生记录上线之前，需要从触发消息补出这次任务所属的例行任务。按同一个来源归类当前和已删除的执行。
function routineSource(db: Executor) {
  const trigger = db
    .select({ routineId: messages.routineId, routineName: messages.routineName })
    .from(messages)
    .where(
      and(
        isNotNull(runs.fireId),
        isNull(routineOccurrences.fireId),
        eq(messages.fireId, runs.fireId),
        eq(messages.channelId, runs.channelId),
        eq(messages.authorKind, "routine"),
      ),
    )
    .orderBy(desc(messages.createdAt), desc(messages.id))
    .limit(1)
    .as("trigger_message");
  const routineId = sql<
    string | null
  >`coalesce(${routineOccurrences.routineId}, ${trigger.routineId}, ${runs.origin}->>'routineId')`;
  const routineName = sql<
    string | null
  >`coalesce(${routineOccurrences.name}, ${trigger.routineName})`;
  return { trigger, routineId, routineName };
}

/** 调用方在同一事务里紧接着删除指定对象。删 Bot 还会删除它的对话，里面可能有其他同事完成的工作。 */
export async function preserveRunUsage(
  tx: Executor,
  target: { botId: string } | { chatId: string },
) {
  const { trigger, routineId } = routineSource(tx);
  const scope =
    "chatId" in target
      ? eq(runs.channelId, target.chatId)
      : or(
          eq(runs.botId, target.botId),
          inArray(
            runs.channelId,
            tx.select({ id: channels.id }).from(channels).where(eq(channels.botId, target.botId)),
          ),
        );
  await tx
    .insert(archived)
    .select(
      tx
        .select({
          runId: runs.id,
          botId: runs.botId,
          modelRef: runs.modelRef,
          routineId: routineId.as("routine_id"),
          startedAt: runs.startedAt,
          input: runs.inputTokens,
          output: runs.outputTokens,
          cacheRead: runs.cacheReadTokens,
          cacheWrite: runs.cacheWriteTokens,
        })
        .from(runs)
        .leftJoin(routineOccurrences, eq(routineOccurrences.fireId, runs.fireId))
        .leftJoinLateral(trigger, sql`true`)
        .where(scope),
    )
    .onConflictDoNothing();
}

async function archivedUsage(db: Executor, window: Window) {
  const { totals, used } = aggregate(archived);
  const botName = sql<string>`coalesce(${bots.name}, '已删除的 Bot · ' || left(${archived.botId},6))`;
  const routineName = sql<
    string | null
  >`coalesce(${routines.name}, '已删除的例行任务 · ' || left(${archived.routineId},6))`;
  return db
    .select({
      botId: archived.botId,
      botName,
      modelRef: archived.modelRef,
      routineId: archived.routineId,
      routineName,
      ...totals,
    })
    .from(archived)
    .leftJoin(bots, eq(archived.botId, bots.id))
    .leftJoin(routines, eq(archived.routineId, routines.id))
    .where(
      and(
        inPeriod(archived.startedAt, window),
        window.botId ? eq(archived.botId, window.botId) : undefined,
      ),
    )
    .groupBy(
      archived.botId,
      bots.name,
      archived.modelRef,
      archived.routineId,
      routines.name,
      ...used,
    );
}

/** 同一次触发可以唤醒多个 Bot，每个任务只关联一个当时的任务名称。统计期内改过名时优先显示最新的可用名称。 */
export async function runUsage(db: Executor, window: Window) {
  const { trigger, routineId, routineName } = routineSource(db);
  const { totals, used } = aggregate({
    input: runs.inputTokens,
    output: runs.outputTokens,
    cacheRead: runs.cacheReadTokens,
    cacheWrite: runs.cacheWriteTokens,
  });
  const current = await db
    .select({
      botId: runs.botId,
      botName: bots.name,
      modelRef: runs.modelRef,
      routineId,
      routineName,
      ...totals,
    })
    .from(runs)
    .innerJoin(bots, eq(bots.id, runs.botId))
    .leftJoin(routineOccurrences, eq(routineOccurrences.fireId, runs.fireId))
    .leftJoinLateral(trigger, sql`true`)
    .where(
      and(
        inPeriod(runs.startedAt, window),
        window.botId ? eq(runs.botId, window.botId) : undefined,
      ),
    )
    .groupBy(runs.botId, bots.name, runs.modelRef, routineId, routineName, ...used)
    .orderBy(desc(sql`max(${runs.startedAt})`));
  return [...current, ...(await archivedUsage(db, window))];
}

/** 接话判断只属于团队和对应模型。没有任何任务时也可能有用量。 */
export async function selectedUsage(db: Executor, window: Window) {
  const { input, output, cacheRead, cacheWrite, modelRef } = selectionUsage;
  const { totals, used } = aggregate({ input, output, cacheRead, cacheWrite });
  return db
    .select({ modelRef, ...totals })
    .from(selectionUsage)
    .where(inPeriod(selectionUsage.createdAt, window))
    .groupBy(modelRef, ...used);
}

/** 从已开启的提醒开始查询，无人开启时不扫描任务。两个子查询共用快照，删除任务不会重复计量。 */
export async function reachedReminders(db: Executor, timezone: string, at: Date) {
  const window = { period: "month", timezone, at } as const;
  const { botId, monthlyTokens } = botUsageReminders;
  const active = db
    .select({
      total: sql`sum(${runs.inputTokens}::bigint + ${runs.outputTokens} + ${runs.cacheReadTokens} + ${runs.cacheWriteTokens})`,
    })
    .from(runs)
    .where(and(eq(runs.botId, botId), inPeriod(runs.startedAt, window)));
  const removed = db
    .select({
      total: sql`sum(${archived.input}::bigint + ${archived.output} + ${archived.cacheRead} + ${archived.cacheWrite})`,
    })
    .from(archived)
    .where(and(eq(archived.botId, botId), inPeriod(archived.startedAt, window)));
  const used = sql<number>`coalesce((${active}),0) + coalesce((${removed}),0)`.mapWith(Number);
  const rows = await db
    .select({ botId, monthlyTokens, used })
    .from(botUsageReminders)
    .orderBy(botId);
  return rows.filter((row) => row.used >= row.monthlyTokens);
}

/** 只读取已开启的月度提醒，Bot 当月尚无任务时仍能改动提醒。 */
export async function reminders(db: Executor, botId?: string) {
  return db
    .select()
    .from(botUsageReminders)
    .where(botId ? eq(botUsageReminders.botId, botId) : undefined)
    .orderBy(botUsageReminders.botId);
}

/** Bot 已删除或编号不存在时返回 false。 */
export async function hasBot(db: Executor, id: string): Promise<boolean> {
  const [bot] = await db.select({ id: bots.id }).from(bots).where(eq(bots.id, id));
  return bot !== undefined;
}

/** 传 null 时删除提醒。并发删除 Bot 导致外键失效时按 Bot 不存在处理。 */
export async function setReminder(
  db: Executor,
  { botId, monthlyTokens }: UsageReminder,
): Promise<void> {
  if (monthlyTokens === null) {
    await db.delete(botUsageReminders).where(eq(botUsageReminders.botId, botId));
    return;
  }
  await db
    .insert(botUsageReminders)
    .values({ botId, monthlyTokens })
    .onConflictDoUpdate({ target: botUsageReminders.botId, set: { monthlyTokens } })
    .catch((error: unknown) => {
      if (pgErrorCode(error) === "23503") throw new AppError("not-found", "没有这个 Bot");
      throw error;
    });
}

/** 用量汇总中的一组执行记录，四类 token 已经在数据库中求和。 */
export type RunUsage = Awaited<ReturnType<typeof runUsage>>[number];

/** 同一模型的一组自动接话判断。 */
export type SelectionUsage = Awaited<ReturnType<typeof selectedUsage>>[number];
