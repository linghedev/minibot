/**
 * 例行任务（PRD 4.6）的数据库查询：`routines` 表，以及判断规则、写交接、写给模型看的说明时要读的几处（Bot、对话、任务、上一次的回复）。
 * 本功能的 `routines.service.ts` 和 `scheduler.service.ts` 共用。
 */
import type { Part, RunStatus } from "@minibot/protocol/api";
import { and, asc, desc, eq, isNotNull, isNull, lte, sql } from "drizzle-orm";
import type { Executor } from "#core/db/client.ts";
import {
  hookEvents,
  bots,
  channels,
  docRoutines,
  documents,
  messages,
  routines,
  runs,
} from "#core/db/schema/index.ts";

/** 每条记录对应一次调用或重放。 */
export type HookEventRow = typeof hookEvents.$inferSelect;

/** `routines` 表的一行。 */
export type RoutineRow = typeof routines.$inferSelect;

/** 新建一条例行任务时写的列；不写的列用表的默认值（启用、没有下次时间、触发 0 次）。 */
export type NewRoutine = Omit<typeof routines.$inferInsert, "id">;

/** 改一条例行任务时能改的列，只改写了的。 */
export type RoutineChanges = Partial<NewRoutine>;

/** 一条例行任务发到的对话：Bot 自己的对话（`botId` 是那个 Bot，`owner` 是它的名称），或群聊（`botId` 为空，`name` 是群聊的名称）。 */
export type RoutineChat = { botId: string | null; name: string | null; owner: string | null };

/** 一条例行任务；没有时是 `undefined`。 */
export async function findRoutine(db: Executor, id: string): Promise<RoutineRow | undefined> {
  const [row] = await db.select().from(routines).where(eq(routines.id, id));
  return row;
}

/** 这个 Bot 名下的一条例行任务；不是它名下的、没有这一条时是 `undefined`。 */
export async function findBotRoutine(
  db: Executor,
  botId: string,
  id: string,
): Promise<RoutineRow | undefined> {
  const [row] = await db
    .select()
    .from(routines)
    .where(and(eq(routines.id, id), eq(routines.botId, botId)));
  return row;
}

/** 这个 Bot 名下的全部例行任务，按创建的先后排。 */
export async function listBotRoutines(db: Executor, botId: string) {
  const rows = await db
    .select({
      row: routines,
      docId: docRoutines.docId,
      title: sql<
        string | null
      >`case when ${documents.deliveredAt} is not null and ${documents.trashedAt} is null then ${documents.manifest}->>'title' end`,
      paused: sql<boolean>`${documents.id} is null or ${documents.trashedAt} is not null`,
    })
    .from(routines)
    .leftJoin(docRoutines, eq(docRoutines.routineId, routines.id))
    .leftJoin(documents, eq(documents.id, docRoutines.docId))
    .where(eq(routines.botId, botId))
    .orderBy(asc(routines.createdAt), asc(routines.id));
  return rows.map(({ row, docId, title, paused }) => ({
    ...row,
    ...(docId && {
      document: {
        ...(title && { id: docId }),
        title: title ?? (paused ? "已移除的文档" : "未交付的文档"),
        paused,
      },
    }),
  }));
}

/** 全部例行任务，新建的排在前面。 */
export async function listAllRoutines(db: Executor): Promise<RoutineRow[]> {
  return db.select().from(routines).orderBy(desc(routines.createdAt), desc(routines.id));
}

/** 有没有这个 Bot。 */
export async function botExists(db: Executor, botId: string): Promise<boolean> {
  const [bot] = await db.select({ id: bots.id }).from(bots).where(eq(bots.id, botId));
  return bot !== undefined;
}

/**
 * 一次任务所在的对话。
 * @returns 没有这个任务时是 `undefined`
 */
export async function findRunChat(db: Executor, runId: string): Promise<string | undefined> {
  const [run] = await db.select({ channelId: runs.channelId }).from(runs).where(eq(runs.id, runId));
  return run?.channelId;
}

/**
 * 这个 Bot 名下叫这个名字（不区分大小写）的例行任务的 id。
 * @returns 没有时是 `undefined`
 */
export async function findSameName(
  db: Executor,
  botId: string,
  name: string,
): Promise<string | undefined> {
  const [same] = await db
    .select({ id: routines.id })
    .from(routines)
    .where(and(eq(routines.botId, botId), sql`lower(${routines.name}) = lower(${name})`));
  return same?.id;
}

/**
 * 插一条例行任务。
 * @returns 插好的整行
 */
export async function insertRoutine(db: Executor, values: NewRoutine): Promise<RoutineRow> {
  const [row] = await db.insert(routines).values(values).returning();
  // `insert … returning` 插一行就返回一行。
  return row!;
}

/** 默认时区的变化会改变未指定时区的周期任务的实际触发时间。与设置在同一事务里换版，防止复用原授权。 */
export async function reviseDefaultSchedules(tx: Executor) {
  const rows = await tx
    .update(routines)
    .set({ revision: sql`${routines.revision}+1` })
    .where(and(isNull(routines.timezone), isNotNull(routines.cron)))
    .returning({ id: routines.id });
  return rows.map((row) => row.id);
}

/** 修改定义并递增版本。返回实际写入的完整定义，已删除时返回 undefined。`changes` 不能是空的（空的 `set` 是一条不合法的 SQL）。 */
export async function updateRoutine(
  db: Executor,
  id: string,
  changes: RoutineChanges,
): Promise<RoutineRow | undefined> {
  const [row] = await db
    .update(routines)
    .set({ ...changes, revision: sql`${routines.revision}+1` })
    .where(eq(routines.id, id))
    .returning();
  return row;
}

/**
 * 删一条例行任务。
 * @returns 它所属的 Bot；没有这一条时是 `undefined`
 */
export async function deleteRoutine(db: Executor, id: string): Promise<string | undefined> {
  const [row] = await db
    .delete(routines)
    .where(eq(routines.id, id))
    .returning({ botId: routines.botId });
  return row?.botId;
}

/** 删掉触发过的一次性例行任务。触发期间被改成别的时间或改成 cron 的（`once_at` 不再是 `onceAt`）不删。 */
export async function deleteFiredOnce(db: Executor, id: string, onceAt: Date): Promise<void> {
  await db.delete(routines).where(and(eq(routines.id, id), eq(routines.onceAt, onceAt)));
}

/** 记下一条例行任务下次触发的时间，`null` 是不会再定时触发。 */
export async function setNextAt(db: Executor, id: string, nextAt: Date | null): Promise<void> {
  await db.update(routines).set({ nextAt }).where(eq(routines.id, id));
}

/** 记下这一次触发：时间、触发标记，结果改成执行中，累计次数加一。 */
export async function markFired(
  db: Executor,
  id: string,
  fire: { at: Date; fireId: string },
): Promise<void> {
  await db
    .update(routines)
    .set({
      lastAt: fire.at,
      lastFireId: fire.fireId,
      lastStatus: "running",
      count: sql`${routines.count} + 1`,
    })
    .where(eq(routines.id, id));
}

/**
 * 改上一次触发的结果。只改 `last_fire_id` 还是这个触发标记的那一条：之后又触发过的，结果跟着最近的一次。
 * @returns 改了的那一条所属的 Bot；没有改时是 `undefined`
 */
export async function setLastStatus(
  db: Executor,
  fireId: string,
  status: "running" | "succeeded" | "partial" | "failed" | "cancelled",
): Promise<string | undefined> {
  const [row] = await db
    .update(routines)
    .set({ lastStatus: status })
    .where(eq(routines.lastFireId, fireId))
    .returning({ botId: routines.botId });
  return row?.botId;
}

/** server 启动时：上次进程退出时结果还是执行中的，改成失败。 */
export async function failRunning(db: Executor): Promise<void> {
  await db.update(hookEvents).set({ status: "failed" }).where(eq(hookEvents.status, "running"));
  await db.update(routines).set({ lastStatus: "failed" }).where(eq(routines.lastStatus, "running"));
}

/** server 启动时：启用的一次性例行任务时间不晚于 `now` 的，停用并去掉下次时间。 */
export async function disableExpired(db: Executor, now: Date): Promise<void> {
  await db
    .update(routines)
    .set({ enabled: false, nextAt: null })
    .where(and(eq(routines.enabled, true), lte(routines.onceAt, now)));
}

/**
 * webhook 链接里的随机串对应的例行任务。
 * @returns 没有时是 `undefined`
 */
export async function findHookTarget(db: Executor, token: string): Promise<RoutineRow | undefined> {
  const [row] = await db.select().from(routines).where(eq(routines.webhookToken, token));
  return row;
}

/**
 * 某一次触发里这个 Bot 最后的那条回复：内容和它的任务的状态（替 Bot 发的提示没有任务，状态是 `undefined`）。
 * @returns 那次没有它的回复时是 `undefined`
 */
export async function findFireReply(
  db: Executor,
  fire: { fireId: string; botId: string },
): Promise<{ parts: Part[]; status: RunStatus | undefined } | undefined> {
  const [reply] = await db
    .select({ parts: messages.parts, status: runs.status })
    .from(messages)
    .leftJoin(runs, eq(runs.id, messages.runId))
    .where(
      and(
        eq(messages.fireId, fire.fireId),
        eq(messages.authorKind, "bot"),
        eq(messages.authorId, fire.botId),
      ),
    )
    .orderBy(desc(messages.createdAt))
    .limit(1);
  return reply && { parts: reply.parts, status: reply.status ?? undefined };
}

/**
 * 一个对话是谁的：Bot 自己的对话带着那个 Bot 的名称，群聊带着群聊的名称。
 * @returns 没有这个对话时是 `undefined`
 */
export async function findChat(db: Executor, chatId: string): Promise<RoutineChat | undefined> {
  const [chat] = await db
    .select({ botId: channels.botId, name: channels.name, owner: bots.name })
    .from(channels)
    .leftJoin(bots, eq(bots.id, channels.botId))
    .where(and(eq(channels.id, chatId), isNull(channels.parentId)));
  return chat;
}

/** 直接给 Bot 创建入口时使用它自己的对话。 */
export async function botChannel(db: Executor, botId: string) {
  const [row] = await db
    .select({ id: channels.id })
    .from(channels)
    .where(eq(channels.botId, botId));
  return row?.id;
}
/** 先写请求再派发，避免快速结束时找不到对应记录。 */
export async function recordHook(db: Executor, event: typeof hookEvents.$inferInsert) {
  const [row] = await db.insert(hookEvents).values(event).returning({ id: hookEvents.id });
  return row!.id;
}
/** 按触发标记更新，同一任务的并发请求互不覆盖。 */
export async function finishHook(
  db: Executor,
  id: string,
  status: typeof hookEvents.$inferSelect.status,
  reply: string | null,
) {
  await db.update(hookEvents).set({ status, reply }).where(eq(hookEvents.id, id));
}
/** 最近五十次调用，包含被过滤的请求。 */
export async function recentHooks(db: Executor, id: string) {
  return db
    .select()
    .from(hookEvents)
    .where(eq(hookEvents.routineId, id))
    .orderBy(desc(hookEvents.createdAt))
    .limit(50);
}
/** 重放始终使用原任务的当前配置。 */
export async function replaySource(db: Executor, id: string) {
  const [row] = await db
    .select({ request: hookEvents.request, target: routines })
    .from(hookEvents)
    .innerJoin(routines, eq(routines.id, hookEvents.routineId))
    .where(eq(hookEvents.id, id));
  return row;
}
