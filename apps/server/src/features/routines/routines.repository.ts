/**
 * 例行任务（PRD 4.6）的数据库查询：`routines` 表，以及判断规则、写交接、写给模型看的说明时要读的几处（Bot、对话、任务、上一次的回复）。
 * 本功能的 `routines.service.ts` 和 `scheduler.service.ts` 共用。
 */
import type { Part, RunStatus } from "@minibot/protocol/api";
import { and, asc, desc, eq, isNotNull, isNull, ne, or, sql } from "drizzle-orm";
import type { Executor } from "#core/db/client.ts";
import {
  bots,
  channels,
  docRoutines,
  documents,
  messages,
  routineOccurrences as occurrences,
  routines,
  runs,
  sourceWatchStates,
} from "#core/db/schema/index.ts";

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

/** 在事务内锁住计划，读取与领取之间不允许启停、换版或删除。 */
export async function lockRoutine(tx: Executor, id: string) {
  const [row] = await tx.select().from(routines).where(eq(routines.id, id)).for("update");
  return row;
}

/** 启动时已锁定定义。为旧指令补接收人，不改变设备授权、计划版本或漏跑记录。 */
export async function bindLegacyMentions(tx: Executor, id: string, mentionBotIds: string[]) {
  await tx
    .update(routines)
    .set({ mentionBotIds })
    .where(and(eq(routines.id, id), isNull(routines.mentionBotIds)));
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

// 领取后仍关联同一条记录，旧窗口的立即触发不能再走新建记录的路径。
const missedOnce = and(
  eq(routines.id, occurrences.routineId),
  eq(routines.revision, occurrences.revision),
  eq(routines.onceAt, occurrences.scheduledAt),
  or(eq(occurrences.status, "missed"), eq(occurrences.via, "makeup")),
);

/** 只匹配当前版本错过的一次性计划，手动停用或周期计划仍可另行触发。 */
export async function missedOnceId(db: Executor, id: string) {
  const [row] = await db
    .select({ id: occurrences.id })
    .from(routines)
    .innerJoin(occurrences, missedOnce)
    .where(eq(routines.id, id));
  return row?.id;
}

/** 这个 Bot 名下的全部例行任务，按创建的先后排。 */
export async function listBotRoutines(db: Executor, botId: string) {
  const rows = await db
    .select({
      row: routines,
      missedId: occurrences.id,
      claimed: occurrences.fireId,
      baselineAt: sourceWatchStates.baselineAt,
      checkedAt: sourceWatchStates.checkedAt,
      checkFailed: sourceWatchStates.failed,
      docId: docRoutines.docId,
      title: sql<
        string | null
      >`case when ${documents.deliveredAt} is not null and ${documents.trashedAt} is null then ${documents.manifest}->>'title' end`,
      paused: sql<boolean>`${documents.id} is null or ${documents.trashedAt} is not null`,
    })
    .from(routines)
    .leftJoin(occurrences, missedOnce)
    .leftJoin(
      sourceWatchStates,
      and(
        eq(sourceWatchStates.routineId, routines.id),
        eq(sourceWatchStates.revision, routines.revision),
      ),
    )
    .leftJoin(docRoutines, eq(docRoutines.routineId, routines.id))
    .leftJoin(documents, eq(documents.id, docRoutines.docId))
    .where(eq(routines.botId, botId))
    .orderBy(asc(routines.createdAt), asc(routines.id));
  return rows.map(
    ({ row, docId, title, paused, baselineAt, checkedAt, checkFailed, missedId, claimed }) => ({
      ...row,
      ...(missedId && { missedOnce: { id: missedId, claimed: !!claimed } }),
      ...(row.watch && {
        watchState: {
          ...(baselineAt && { baselineAt: baselineAt.getTime() }),
          ...(checkedAt && { checkedAt: checkedAt.getTime() }),
          failed: checkFailed ?? false,
        },
      }),
      ...(docId && {
        document: {
          ...(title && { id: docId }),
          title: title ?? (paused ? "已移除的文档" : "未交付的文档"),
          paused,
        },
      }),
    }),
  );
}

/** 全部例行任务，不排序。 */
export async function listAllRoutines(db: Executor): Promise<RoutineRow[]> {
  return db.select().from(routines);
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
 * 在新建和改名的事务中先锁所属 Bot，再按不区分大小写的名称查重。
 * 锁住 Bot 而非任务，第一次新建时也能串行检查，旧库的重名任务仍可以改名。
 * @returns 没有时是 `undefined`
 */
export async function lockAndFindSameName(
  db: Executor,
  botId: string,
  name: string,
  except?: string,
): Promise<string | undefined> {
  await db.select({ id: bots.id }).from(bots).where(eq(bots.id, botId)).for("update");
  const [same] = await db
    .select({ id: routines.id })
    .from(routines)
    .where(
      and(
        eq(routines.botId, botId),
        sql`lower(${routines.name}) = lower(${name})`,
        except ? ne(routines.id, except) : undefined,
      ),
    )
    .limit(1);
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

/** 只修改校验过的版本，避免并发写入把互不兼容的监控和 webhook 合在一起。 */
export async function updateRoutine(
  db: Executor,
  current: RoutineRow,
  changes: RoutineChanges,
): Promise<RoutineRow | undefined> {
  const [row] = await db
    .update(routines)
    .set({ ...changes, revision: sql`${routines.revision}+1` })
    .where(and(eq(routines.id, current.id), eq(routines.revision, current.revision)))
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

/** 只删除触发时的那一版一次性任务，执行期间被改过的定义保留。 */
export async function deleteFiredOnce(db: Executor, id: string, revision: number): Promise<void> {
  await db
    .delete(routines)
    .where(and(eq(routines.id, id), eq(routines.revision, revision), isNotNull(routines.onceAt)));
}

/** 下次到点的时刻和当时使用的时区、版本。 */
export type NextPlan = Pick<RoutineRow, "nextAt" | "nextRevision" | "nextTimezone">;

/** 旧版本排好的定时器不能覆盖新定义的计划。启动时过期的一次性任务在同一事务中自动停用。 */
export async function setNextAt(db: Executor, row: RoutineRow, plan: NextPlan, expired = false) {
  const rows = await db
    .update(routines)
    .set({ ...plan, ...(expired && { enabled: false }) })
    .where(and(eq(routines.id, row.id), eq(routines.revision, row.revision)))
    .returning({ id: routines.id });
  return rows.length > 0;
}

/** 记下这一次触发：时间、触发标记，结果改成执行中，累计次数加一。 */
export async function markFired(
  db: Executor,
  id: string,
  fire: { at: Date; fireId: string },
  plan?: NextPlan,
): Promise<void> {
  await db
    .update(routines)
    .set({
      ...plan,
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
  await db.update(routines).set({ lastStatus: "failed" }).where(eq(routines.lastStatus, "running"));
}

/**
 * webhook 链接里的随机串对应的例行任务。
 * @returns 没有时是 `undefined`
 */
export async function findHookTarget(
  db: Executor,
  token: string,
): Promise<{ id: string; enabled: boolean } | undefined> {
  const [row] = await db
    .select({ id: routines.id, enabled: routines.enabled })
    .from(routines)
    .where(eq(routines.webhookToken, token));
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
    .where(eq(channels.id, chatId));
  return chat;
}
