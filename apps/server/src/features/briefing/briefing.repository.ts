/**
 * 简报只查对话名单、任务状态和来源编号。重试会把原回复指向新任务，按消息关联可排除已被取代的失败。
 * 工具调用还要检查真实的首条输入和插话，不能只信任务开始时记录的成员。
 */
import {
  and,
  eq,
  exists,
  gte,
  inArray,
  isNotNull,
  isNull,
  lte,
  notExists,
  or,
  sql,
} from "drizzle-orm";
import { alias } from "drizzle-orm/pg-core";
import type { Executor } from "#core/db/client.ts";
import {
  bots,
  channels,
  chatMembers,
  chatUsers,
  imInputs,
  messages,
  runs,
  users,
} from "#core/db/schema/index.ts";
import type { CallSource } from "#core/hub/hub.ts";

/** 网页按当前成员取名单。Bot 还须在目标群内，例行任务没有可借用的成员身份。 */
export async function briefingChats(db: Executor, memberId?: string, botId?: string) {
  return db
    .select({ id: channels.id, botId: channels.botId, name: channels.name, botName: bots.name })
    .from(channels)
    .leftJoin(bots, eq(bots.id, channels.botId))
    .leftJoin(
      chatUsers,
      and(eq(chatUsers.channelId, channels.id), eq(chatUsers.userId, memberId ?? "")),
    )
    .leftJoin(
      chatMembers,
      and(eq(chatMembers.channelId, channels.id), eq(chatMembers.botId, botId ?? "")),
    )
    .where(
      or(
        isNotNull(channels.botId),
        and(
          isNull(channels.botId),
          memberId === undefined
            ? undefined
            : sql`${channels.restrictUsers} = (${chatUsers.userId} is not null)`,
          botId === undefined
            ? undefined
            : or(eq(channels.restrictBots, false), isNotNull(chatMembers.botId)),
        ),
      ),
    );
}

/** 只读仍在执行、归属和当前调用一致的任务。原消息来自聊天软件时，网页重试也不能把它当内部指令。 */
export async function briefingInputs(db: Executor, source: CallSource) {
  return db
    .select({
      origin: runs.origin,
      chatId: runs.channelId,
      messageId: messages.id,
      inputChatId: messages.channelId,
      initial: isNull(imInputs.delivery),
      external: sql<boolean>`${imInputs.placeId} is not null or ${messages.source} is not null`,
      authorKind: messages.authorKind,
      authorId: messages.authorId,
      memberId: users.id,
      routineId: messages.routineId,
      via: messages.routineVia,
      fireId: messages.fireId,
    })
    .from(runs)
    .innerJoin(imInputs, eq(imInputs.runId, runs.id))
    .innerJoin(messages, eq(messages.id, imInputs.messageId))
    .leftJoin(users, eq(users.id, messages.authorId))
    .where(
      and(
        eq(runs.id, source.jobId),
        eq(runs.botId, source.botId),
        eq(runs.machineId, source.machineId),
        eq(runs.sessionId, source.sessionId),
        eq(runs.status, "running"),
      ),
    );
}

// 解绑聊天软件会连带删除部分输入关联。必须还查得到内部首条输入，不能只看是否查到了外部插话。
function internalReply(db: Executor) {
  const input = alias(messages, "briefing_input");
  return and(
    isNull(messages.source),
    sql`${runs.origin}->>'kind' in ('member', 'routine')`,
    exists(
      db
        .select({ id: imInputs.messageId })
        .from(imInputs)
        .where(and(eq(imInputs.runId, messages.runId), isNull(imInputs.delivery))),
    ),
    notExists(
      db
        .select({ id: imInputs.messageId })
        .from(imInputs)
        .innerJoin(input, eq(input.id, imInputs.messageId))
        .where(
          and(
            eq(imInputs.runId, messages.runId),
            or(
              isNotNull(imInputs.placeId),
              isNotNull(input.source),
              eq(input.routineVia, "webhook"),
            ),
          ),
        ),
    ),
  );
}

/** 只取活动任务和时间范围内尚有关联回复的结果。不读错误原文、指令和工作记录。 */
export async function briefingRuns(
  db: Executor,
  chatIds: string[],
  since: Date,
  now: Date,
  internal: boolean,
) {
  return db
    .select({
      id: runs.id,
      chatId: runs.channelId,
      botId: runs.botId,
      messageId: messages.id,
      status: runs.status,
      startedAt: runs.startedAt,
      endedAt: runs.endedAt,
      fireId: runs.fireId,
    })
    .from(runs)
    .innerJoin(messages, eq(messages.runId, runs.id))
    .where(
      and(
        inArray(runs.channelId, chatIds),
        or(
          eq(runs.status, "running"),
          and(
            inArray(runs.status, ["failed", "partial", "succeeded"]),
            gte(runs.endedAt, since),
            lte(runs.endedAt, now),
          ),
        ),
        internal ? internalReply(db) : undefined,
      ),
    );
}

/** 凭证和草稿可能产生于今天之前。按原消息单独核对它们及例行任务的来源。 */
export async function internalMessages(db: Executor, ids: string[]) {
  if (!ids.length) return new Set<string>();
  const rows = await db
    .select({ id: messages.id })
    .from(messages)
    .leftJoin(runs, eq(messages.runId, runs.id))
    .where(
      and(
        inArray(messages.id, ids),
        // 例行任务的入口是触发指令，卡片和草稿的入口是 Bot 回复。
        or(
          and(
            eq(messages.authorKind, "routine"),
            inArray(messages.routineVia, ["manual", "schedule"]),
            isNull(messages.source),
          ),
          internalReply(db),
        ),
      ),
    );
  return new Set(rows.map((row) => row.id));
}
