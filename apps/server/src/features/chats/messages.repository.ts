/**
 * `messages` 表的查询：插一条消息、改一条回复的段落、按对话分页取消息（连同它的任务）、启动时收拾中断的回复。
 * 对话这个功能的几个 service 共用：消息这一层（`messages.service.ts`）、任务（`runs.service.ts` 等）、已读（`reads.service.ts`）。
 * Bot 被唤醒时找背景的那几个查询在 `history.repository.ts`，用到这里的 `position`、`kindIs`。
 *
 * 消息的先后按 `(created_at, id)` 排，在 SQL 里比较，不把时间取到 JS 里：数据库的时间精确到微秒，`Date` 只到毫秒，
 * 取出来再比会把同一毫秒里的消息排错。
 */
import type { MessageReference, Part, SearchMessagesQuery } from "@minibot/protocol/api";
import type { ReactionBody, Reaction } from "@minibot/protocol/api";
import {
  and,
  desc,
  eq,
  inArray,
  isNotNull,
  isNull,
  gte,
  lt,
  ne,
  or,
  type SQL,
  sql,
} from "drizzle-orm";
import { type Executor, pgConstraint, pgErrorCode } from "#core/db/client.ts";
import { messageAttachments, imInputs, messages, runs } from "#core/db/schema/index.ts";
import { channels } from "#core/db/schema/index.ts";
import { messageReactions } from "#core/db/schema/index.ts";
import { AppError } from "#core/errors.ts";
import type { RunRow } from "./runs.repository.ts";

// `messages.channel_id` 的外键，名字见迁移 SQL。
const CHAT_FK = "messages_channel_id_channels_id_fk";

// 插消息被数据库拒绝时，对话不在了的换成给用户看的原因，别的错原样抛出。
// 调用方先确认了对话存在，但在那之后、插入之前，对话可能刚好被删：这时外键 `channel_id` 指向的行没了。
function rejected(error: unknown): never {
  if (pgErrorCode(error) === "23503" && pgConstraint(error) === CHAT_FK)
    throw new AppError("not-found", "没有这个对话");
  throw error;
}

/** `messages` 表的一行。 */
export type MessageRow = typeof messages.$inferSelect;

/** 仅在同一成员范围内查发送回执，防止断线重发创建第二次任务。 */
export async function findSentMessage(
  db: Executor,
  memberId: string,
  clientMessageId: string,
): Promise<MessageRow | undefined> {
  const [row] = await db
    .select()
    .from(messages)
    .where(
      and(
        eq(messages.authorKind, "member"),
        eq(messages.authorId, memberId),
        eq(messages.clientMessageId, clientMessageId),
      ),
    );
  return row;
}

/** 插一条消息时写的列；不写的列用表的默认值（id、时间，`parts` 为空）。 */
export type NewMessage = typeof messages.$inferInsert;

/** 一条消息和它的任务（只有 Bot 的回复才有任务）。 */
export type MessageWithRun = { message: MessageRow; run: RunRow | null };

/**
 * 「这条消息排在 id 为 `id` 的那条之前（`<`）或之后（`>`）」的条件。`id` 那条不存在时什么都不满足。
 * 在 SQL 里比较，原因见本文件开头。
 */
export function position(op: "<" | ">", id: string): SQL {
  return sql`(${messages.createdAt}, ${messages.id}) ${sql.raw(op)} (select c.created_at, c.id from ${messages} c where c.id = ${id})`;
}

/** 「消息的第一段是 `kind` 这一种」的条件。 */
export function kindIs(kind: Part["kind"]): SQL {
  return sql`${messages.parts}->0->>'kind' = ${kind}`;
}

/**
 * 往 `messages` 表插一行。
 * @param db 数据库，或者调用方开的事务：在事务里时，这一行和调用方的别的改动一起提交或回滚
 * @returns 插好的整行，带着数据库填的 id 和 `created_at`
 * @throws 对话已经不在了（比如刚好被删）时 `AppError("not-found", "没有这个对话")`；数据库的别的错误原样抛出
 */
export async function insertMessage(db: Executor, values: NewMessage): Promise<MessageRow> {
  const [row] = await db.insert(messages).values(values).returning().catch(rejected);
  // `insert … returning` 插一行就返回一行。
  return row!;
}

/**
 * 和插入新任务放在同一个事务里。原回复只能接手一次，过期的请求连同新任务一起回滚。
 * @param parts 已脱敏、重新编号的旧工具步骤
 */
export async function retryReply(
  db: Executor,
  reply: Pick<MessageRow, "id" | "runId">,
  runId: string,
  parts: Part[],
): Promise<MessageRow> {
  const [row] = await db
    .update(messages)
    .set({ runId, parts })
    .where(
      and(
        eq(messages.id, reply.id),
        reply.runId === null ? isNull(messages.runId) : eq(messages.runId, reply.runId),
      ),
    )
    .returning();
  if (!row) throw new AppError("conflict", "这条回复已经更新");
  return row;
}

/** 换掉一条消息的段落。消息已经不在了（随 Bot、对话级联删掉）时什么都不改，不算出错。 */
export async function updateMessageParts(db: Executor, id: string, parts: Part[]): Promise<void> {
  await db.update(messages).set({ parts }).where(eq(messages.id, id));
}

/** 一次任务的那条回复；回复不在了时是 `undefined`。 */
export async function findReplyOfRun(db: Executor, runId: string): Promise<MessageRow | undefined> {
  const [row] = await db.select().from(messages).where(eq(messages.runId, runId));
  return row;
}

/** 这条消息在不在这个对话里。 */
export async function messageInChat(db: Executor, id: string, chatId: string): Promise<boolean> {
  const [row] = await db
    .select({ id: messages.id })
    .from(messages)
    .where(and(eq(messages.id, id), eq(messages.channelId, chatId)));
  return row !== undefined;
}

/**
 * 一个对话里最新的 `limit` 条消息（或者排在 `before` 那条之前的），连同它们的任务，从晚到早排；同一时刻的按 id 排。
 * @param before 只取排在这条之前的；不写就是从最新的一条起
 */
export async function latestMessages(
  db: Executor,
  chatId: string,
  before: string | undefined,
  limit: number,
): Promise<MessageWithRun[]> {
  return db
    .select({ message: messages, run: runs })
    .from(messages)
    .leftJoin(runs, eq(runs.id, messages.runId))
    .where(and(eq(messages.channelId, chatId), before ? position("<", before) : undefined))
    .orderBy(desc(messages.createdAt), desc(messages.id))
    .limit(limit);
}

/**
 * 只在正文里按字面找，不把工具参数、输出、凭证卡片带进搜索结果。每条消息最多取一个片段，分页沿用消息的时间和 id。
 */
export function searchMessageRows(
  db: Executor,
  query: SearchMessagesQuery,
  limit: number,
  scope?: {
    chatIds: string[];
    runId: string;
    placeId: string | null;
    from?: string | undefined;
    until?: string | undefined;
  },
) {
  const permitted =
    scope &&
    and(
      inArray(messages.channelId, scope.chatIds),
      or(isNull(messages.runId), ne(messages.runId, scope.runId)),
      sql`not exists(select 1 from ${imInputs} where ${imInputs.runId}=${scope.runId} and ${imInputs.messageId}=${messages.id})`,
      scope.from ? gte(messages.createdAt, new Date(scope.from)) : undefined,
      scope.until ? lt(messages.createdAt, new Date(scope.until)) : undefined,
      scope.placeId === null
        ? and(
            isNull(messages.source),
            sql`not exists(select 1 from ${imInputs} where ${imInputs.runId}=${messages.runId} and ${imInputs.placeId} is not null)`,
          )
        : sql`(${messages.source}->>'placeId'=${scope.placeId} or (exists(select 1 from ${imInputs} where ${imInputs.runId}=${messages.runId} and ${imInputs.placeId}=${scope.placeId}) and not exists(select 1 from ${imInputs} where ${imInputs.runId}=${messages.runId} and ${imInputs.placeId} is distinct from ${scope.placeId})))`,
    );
  // 游标也须在同一可见范围内。不可见的编号和不存在的编号都不会返回时间或结果。
  const before =
    query.before && scope
      ? db
          .select({ at: messages.createdAt, id: messages.id })
          .from(messages)
          .where(and(permitted, eq(messages.id, query.before)))
      : undefined;
  const needle = sql`lower(${query.q})`;
  const hit = sql<string>`(
    select substr(p->>'text', greatest(1, strpos(lower(p->>'text'), ${needle}) - 24), 144)
    from jsonb_array_elements(${messages.parts}) p
    where p->>'kind' = 'text' and strpos(lower(p->>'text'), ${needle}) > 0
    limit 1
  )`;
  const matches = db
    .select({
      id: messages.id,
      chatId: messages.channelId,
      createdAt: messages.createdAt,
      authorKind: messages.authorKind,
      authorId: messages.authorId,
      routineId: messages.routineId,
      routineName: messages.routineName,
      routineVia: messages.routineVia,
      text: hit.as("excerpt"),
    })
    .from(messages)
    .where(
      and(
        permitted,
        query.chatId
          ? eq(messages.channelId, query.chatId)
          : inArray(
              messages.channelId,
              db.select({ id: channels.id }).from(channels).where(isNull(channels.parentId)),
            ),
        before
          ? sql`(${messages.createdAt},${messages.id}) < ${before}`
          : query.before
            ? position("<", query.before)
            : undefined,
      ),
    )
    .as("matches");
  return db
    .select()
    .from(matches)
    .where(sql`${matches.text} is not null`)
    .orderBy(desc(matches.createdAt), desc(matches.id))
    .limit(limit);
}

/** 在写入引用前锁住原文，避免编辑或撤回漏掉尚未提交的回复。 */
export async function quoteSource(tx: Executor, id: string, chatId: string) {
  const [source] = await tx
    .select({ message: messages, run: runs })
    .from(messages)
    .leftJoin(runs, eq(runs.id, messages.runId))
    .where(and(eq(messages.id, id), eq(messages.channelId, chatId)))
    .for("share", { of: messages });
  return source;
}

/** 仅修改本人在网页发送且尚未撤回的消息。撤回后保留位置，解除附件关联。 */
export async function reviseMemberMessage(
  tx: Executor,
  id: string,
  memberId: string,
  text: string | undefined,
  legacy: boolean,
) {
  const [row] = await tx
    .update(messages)
    .set({
      editVersion: sql`${messages.editVersion} + 1`,
      ...(text === undefined
        ? {
            revision: "recalled" as const,
            recalled: true,
            parts: legacy ? [] : [{ kind: "notice" as const, text: "消息已撤回" }],
            reference: null,
          }
        : { revision: "edited" as const, parts: [{ kind: "text" as const, text }] }),
    })
    .where(
      and(
        eq(messages.id, id),
        eq(messages.authorKind, "member"),
        eq(messages.authorId, memberId),
        isNull(messages.source),
        sql`${messages.revision} is distinct from 'recalled'`,
      ),
    )
    .returning();
  if (!row && legacy) throw new AppError("not-found", "消息已撤回或不是你发送的可修改消息");
  if (!row) throw new AppError("conflict", "只能修改自己在网页发送且尚未撤回的消息");
  if (text === undefined)
    await tx.delete(messageAttachments).where(eq(messageAttachments.messageId, id));
  return row;
}

/** 同一事务里替换一层摘要，包括 Bot 重试所用的原请求。 */
export async function refreshReferences(tx: Executor, chatId: string, reference: MessageReference) {
  await tx
    .update(messages)
    .set({ reference })
    .where(
      and(eq(messages.channelId, chatId), sql`${messages.reference}->>'id' = ${reference.id}`),
    );
}

/** 按 id 取几条消息，连同它们的任务；不存在的不在结果里，顺序不定。 */
export async function messagesByIds(
  db: Executor,
  ids: readonly string[],
): Promise<MessageWithRun[]> {
  return db
    .select({ message: messages, run: runs })
    .from(messages)
    .leftJoin(runs, eq(runs.id, messages.runId))
    .where(inArray(messages.id, [...ids]));
}

/** 未完成任务对应的回复及原任务编号，用于重启时核对已派发的操作。 */
export async function repliesOfRuns(
  db: Executor,
  runIds: readonly string[],
): Promise<{ id: string; runId: string | null; parts: Part[] }[]> {
  return db
    .select({ id: messages.id, runId: messages.runId, parts: messages.parts })
    .from(messages)
    .where(inArray(messages.runId, [...runIds]));
}

/** 同一事务的默认时间相同，回答用实际写入时间，保证问题在回答之前。 */
export async function insertChosenAnswer(
  db: Executor,
  channelId: string,
  authorId: string,
  text: string,
) {
  const [row] = await db
    .insert(messages)
    .values({
      channelId,
      authorKind: "bot",
      authorId,
      parts: [{ kind: "text", text }],
      createdAt: sql`clock_timestamp()`,
    })
    .returning();
  return row!;
}

/** 锁住目标消息直到事务结束，避免检查和写入之间消息被删除。 */
export async function setReaction(
  db: Executor,
  messageId: string,
  memberId: string,
  { kind, active }: ReactionBody,
) {
  const [target] = await db
    .select({ chatId: messages.channelId })
    .from(messages)
    .where(eq(messages.id, messageId))
    .for("key share");
  if (!target) throw new AppError("not-found", "没有这条消息");
  const rows = active
    ? await db
        .insert(messageReactions)
        .values({ messageId, memberId, kind })
        .onConflictDoNothing()
        .returning()
    : await db
        .delete(messageReactions)
        .where(
          and(
            eq(messageReactions.messageId, messageId),
            eq(messageReactions.memberId, memberId),
            eq(messageReactions.kind, kind),
          ),
        )
        .returning();
  return rows.length ? target.chatId : undefined;
}

/** 一页只查一次，没回应的消息省略该字段。 */
export async function pageReactions(db: Executor, ids: string[]) {
  const result = new Map<string, Reaction[]>();
  if (!ids.length) return result;
  const rows = await db
    .select()
    .from(messageReactions)
    .where(inArray(messageReactions.messageId, ids))
    .orderBy(messageReactions.memberId);
  for (const { messageId, ...reaction } of rows) {
    const list = result.get(messageId) ?? [];
    list.push(reaction);
    result.set(messageId, list);
  }
  return result;
}

/** 置顶列表独立于消息分页，最近置顶的排在前面。 */
export function pinnedMessages(db: Executor, chatId: string) {
  return db
    .select()
    .from(messages)
    .where(and(eq(messages.channelId, chatId), isNotNull(messages.pinnedAt)))
    .orderBy(desc(messages.pinnedAt), desc(messages.id));
}

/** 只更新指定对话里的原消息，重复置顶保留第一次的时间。 */
export async function setMessagePin(db: Executor, chatId: string, id: string, pinned: boolean) {
  const [row] = await db
    .update(messages)
    .set({ pinnedAt: pinned ? sql`coalesce(${messages.pinnedAt}, now())` : null })
    .where(and(eq(messages.channelId, chatId), eq(messages.id, id)))
    .returning({ id: messages.id });
  return !!row;
}
