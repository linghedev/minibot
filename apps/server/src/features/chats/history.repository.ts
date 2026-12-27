/**
 * Bot 被唤醒时找背景的查询（`history.service.ts` 用）：它在一段上下文里的上一条回复、它是不是换过机器、替它发的提示、
 * 那之后的新消息、上次没读到内容的回复，以及消息里提到的成员叫什么。
 * 一段上下文是「Bot + 会话 id + 机器」（D1），为什么这样算见 `history.service.ts`。消息的先后用 `messages.repository.ts` 的 `position` 比较。
 */
import { and, asc, desc, eq, inArray, isNotNull, isNull, or, sql } from "drizzle-orm";
import type { Executor } from "#core/db/client.ts";
import { channels, chatMembers, imInputs, messages, runs, users } from "#core/db/schema/index.ts";
import { kindIs, type MessageWithRun, position } from "./messages.repository.ts";

/** 在哪个对话里、找哪个 Bot 的话。 */
export type BotInChat = { chatId: string; botId: string };

/** 一段上下文：哪个会话、在哪台机器上。 */
export type Context = { sessionId: string; machineId: string };

const newestFirst = [desc(messages.createdAt), desc(messages.id)];

// 这个对话里、这个 Bot 说的话。
const byBot = (where: BotInChat) =>
  and(
    eq(messages.channelId, where.chatId),
    eq(messages.authorKind, "bot"),
    eq(messages.authorId, where.botId),
  );

/**
 * 这个 Bot 在这段上下文里的上一条回复：只认在这台机器上执行的任务。
 * @returns 回复和任务的 id；没有时是 `undefined`
 */
export async function lastReplyIn(db: Executor, where: BotInChat, context: Context) {
  const [row] = await db
    .select({ id: messages.id, runId: runs.id })
    .from(messages)
    .innerJoin(runs, eq(runs.id, messages.runId))
    .where(
      and(
        byBot(where),
        eq(runs.sessionId, context.sessionId),
        eq(runs.machineId, context.machineId),
      ),
    )
    .orderBy(...newestFirst)
    .limit(1);
  return row;
}

/**
 * 这个 Bot 在这个对话里换过机器没有：有换机器的事件行，或者在别的机器上有过这个会话的任务。
 */
export async function hasMovedAway(
  db: Executor,
  where: BotInChat,
  context: Context,
): Promise<boolean> {
  const rows = await db
    .select({ id: messages.id })
    .from(messages)
    .leftJoin(runs, eq(runs.id, messages.runId))
    .where(
      and(
        byBot(where),
        or(
          and(isNull(messages.runId), kindIs("machine-changed")),
          and(
            eq(runs.sessionId, context.sessionId),
            sql`${runs.machineId} is distinct from ${context.machineId}`,
          ),
        ),
      ),
    )
    .limit(1);
  return rows.length > 0;
}

/**
 * 替这个 Bot 发的最近一条提示（没有任务、第一段是 `notice` 的消息）。
 * @param before 只看触发消息之前的提示，避免把正在重试的提示当成上次发言
 * @param after 只找排在这条消息之后的；不写就是全部
 */
export async function lastNotice(
  db: Executor,
  where: BotInChat,
  before: string,
  after: string | undefined,
): Promise<{ id: string } | undefined> {
  const [row] = await db
    .select({ id: messages.id })
    .from(messages)
    .where(
      and(
        byBot(where),
        isNull(messages.runId),
        kindIs("notice"),
        position("<", before),
        after === undefined ? undefined : position(">", after),
      ),
    )
    .orderBy(...newestFirst)
    .limit(1);
  return row;
}

/**
 * 对话里排在 `before` 那条之前（和 `after` 那条之后）的消息，连同它们的任务，从晚到早最多 `limit` 条。
 * @param after 不写就是不限
 */
export async function messagesBetween(
  db: Executor,
  chatId: string,
  range: { before: string; after: string | undefined; limit: number },
): Promise<MessageWithRun[]> {
  return db
    .select({ message: messages, run: runs })
    .from(messages)
    .leftJoin(runs, eq(runs.id, messages.runId))
    .where(
      and(
        eq(messages.channelId, chatId),
        position("<", range.before),
        range.after === undefined ? undefined : position(">", range.after),
      ),
    )
    .orderBy(...newestFirst)
    .limit(range.limit);
}

/**
 * 排在 `before` 那条之前、但那条消息建好时还没做完的回复（任务还没结束，或者结束得比它晚），从晚到早最多 `limit` 条。
 */
export async function repliesUnfinishedAt(
  db: Executor,
  chatId: string,
  before: string,
  limit: number,
): Promise<MessageWithRun[]> {
  return db
    .select({ message: messages, run: runs })
    .from(messages)
    .innerJoin(runs, eq(runs.id, messages.runId))
    .where(
      and(
        eq(messages.channelId, chatId),
        position("<", before),
        sql`(${runs.endedAt} is null or ${runs.endedAt} > (select c.created_at from ${messages} c where c.id = ${before}))`,
      ),
    )
    .orderBy(...newestFirst)
    .limit(limit);
}

/** 这几个成员的名字；已经删掉的成员不在里面。 */
export async function memberNames(
  db: Executor,
  ids: readonly string[],
): Promise<Map<string, string>> {
  if (ids.length === 0) return new Map();
  const rows = await db
    .select({ id: users.id, name: users.name })
    .from(users)
    .where(inArray(users.id, [...new Set(ids)]));
  return new Map(rows.map((row) => [row.id, row.name]));
}

/** 只推进当前任务的插话，不可撤销已经进入模型请求的确认。 */
export async function markInput(
  db: Executor,
  runId: string,
  messageId: string,
  state: "accepted" | "applied",
) {
  await db
    .update(imInputs)
    .set({ delivery: state })
    .where(
      and(
        eq(imInputs.runId, runId),
        eq(imInputs.messageId, messageId),
        inArray(imInputs.delivery, ["pending", "accepted"]),
      ),
    );
}

/** 用实际接收名单找出同一段上下文里已经处理的消息。升级前登记过的输入沿用已送达约定。 */
export async function runInputs(db: Executor, runId: string) {
  return db
    .select({ id: imInputs.messageId, delivery: imInputs.delivery })
    .from(imInputs)
    .where(eq(imInputs.runId, runId));
}

/** 消息页批量读取插话处理记录，按原消息时间排列，首条指令和旧任务无需显示回执。 */
export async function pageInputs(db: Executor, ids: string[]) {
  if (!ids.length) return [];
  return db
    .select({ messageId: imInputs.messageId, runId: imInputs.runId, state: imInputs.delivery })
    .from(imInputs)
    .innerJoin(messages, eq(messages.id, imInputs.messageId))
    .where(and(inArray(imInputs.runId, ids), isNotNull(imInputs.delivery)))
    .orderBy(asc(messages.createdAt), asc(messages.id));
}

/** 同时核对发起成员、任务的全部输入来源、Bot 在群聊的当前资格。不同接收位置不能混查。 */
export async function historyAccess(db: Executor, runId: string, botId: string, memberId: string) {
  const rows = await db
    .select({ place: imInputs.placeId, kind: messages.authorKind, author: users.id })
    .from(imInputs)
    .innerJoin(messages, eq(messages.id, imInputs.messageId))
    .leftJoin(users, eq(users.id, messages.authorId))
    .where(eq(imInputs.runId, runId));
  if (rows.some((row) => row.kind !== "member" || row.author !== memberId)) return;
  const places = new Set(rows.map((row) => row.place));
  if (places.size !== 1) return;
  const allowed = await db
    .select({ id: channels.id, botId: channels.botId, name: channels.name })
    .from(channels)
    .leftJoin(
      chatMembers,
      and(eq(chatMembers.channelId, channels.id), eq(chatMembers.botId, botId)),
    )
    .where(
      or(
        eq(channels.botId, botId),
        and(
          isNull(channels.botId),
          or(
            eq(channels.restrictBots, false),
            isNotNull(chatMembers.botId),
            eq(channels.leadBotId, botId),
          ),
        ),
      ),
    );
  return { placeId: rows[0]!.place, allowed };
}
