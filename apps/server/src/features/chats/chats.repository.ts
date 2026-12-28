/**
 * 对话的查询：列出对话和各自最后一条消息的时间、读写群聊设置、删除群聊前要看的消息条数和例行任务、删除。
 * 对话这个功能的几个 service 共用：对话本身（`chats.service.ts`），以及要先确认对话存在的取消息、标记已读、发消息。
 */
import { asc, count, desc, eq, getTableColumns, inArray, or, sql } from "drizzle-orm";
import type { Executor } from "#core/db/client.ts";
import { bots, channels, chatMembers, messages, routines, runs } from "#core/db/schema/index.ts";

/** 对话和它的成员名单。`bot_id` 和 `name` 恰好有一个有值，群聊的成员限制独立于名单中还剩几个 Bot。 */
export type ChatRow = typeof channels.$inferSelect & { memberBotIds: string[] };

/** 对话列表里的一行：对话和它最后一条消息的时间（还没有消息时是 `null`）。 */
export type ChatListRow = Pick<
  ChatRow,
  "id" | "botId" | "name" | "memberBotIds" | "leadBotId" | "restrictBots"
> & {
  lastMessageAt: Date | null;
  preview?: string | null;
  waiting?: boolean | null;
};

/** 把结果发到一个群聊的例行任务。 */
export type RoutineInChat = { id: string; name: string; botId: string };

function memberIds(db: Executor) {
  const members = db
    .select({ id: chatMembers.botId })
    .from(chatMembers)
    .where(eq(chatMembers.channelId, channels.id))
    .orderBy(asc(chatMembers.position));
  return sql<string[]>`array(${members})`;
}

/** 全部对话（或只查 `chatId`），按新建的先后，带着各自最后一条消息的摘要。 */
export async function listChats(db: Executor, chatId?: string): Promise<ChatListRow[]> {
  // 每个对话只按索引取最后一条，工具输出和凭证卡片留在库里。群聊同样需要显示还没有正文的任务状态。
  const last = db
    .select({
      at: messages.createdAt,
      preview: sql<string>`left(coalesce(
      nullif(jsonb_path_query_first(${messages.parts}, '$[*] ? (@.kind == "text" || @.kind == "notice").text') #>> '{}', ''),
      case when ${messages.authorKind} = 'member' then '附件'
           when ${messages.parts} @> '[{"kind":"deliverable"}]' then '交付了文件'
           when ${messages.parts} @> '[{"kind":"machine-changed"}]' then '工作环境已变更'
           when ${messages.parts} @> '[{"kind":"secret-filled"}]' then '已填写凭证'
           when ${messages.parts} @> '[{"kind":"secret","state":"waiting"}]' then null
           when ${messages.runId} is not null then
             (select case ${runs.status} when 'running' then '正在处理' when 'cancelled' then '已停止'
                     when 'failed' then '执行失败' else '已完成' end
              from ${runs} where ${runs.id} = ${messages.runId})
      end
    ), 100)`.as("preview"),
      waiting: sql<boolean>`${messages.parts} @> '[{"kind":"secret","state":"waiting"}]'`.as(
        "waiting",
      ),
    })
    .from(messages)
    .where(eq(messages.channelId, channels.id))
    .orderBy(desc(messages.createdAt), desc(messages.id))
    .limit(1)
    .as("latest");
  return db
    .select({
      id: channels.id,
      botId: channels.botId,
      name: channels.name,
      leadBotId: channels.leadBotId,
      restrictBots: channels.restrictBots,
      memberBotIds: memberIds(db),
      lastMessageAt: last.at,
      preview: last.preview,
      waiting: last.waiting,
    })
    .from(channels)
    .leftJoinLateral(last, sql`true`)
    .where(chatId === undefined ? undefined : eq(channels.id, chatId))
    .orderBy(asc(channels.createdAt), asc(channels.id));
}

/** 一个对话；没有时是 `undefined`。 */
export async function findChat(db: Executor, id: string): Promise<ChatRow | undefined> {
  const [row] = await db
    .select({ ...getTableColumns(channels), memberBotIds: memberIds(db) })
    .from(channels)
    .where(eq(channels.id, id));
  return row;
}

/** 编辑群聊时先锁住对话这一行，随后读取成员名单，避免两次编辑按同一份旧名单校验。 */
export async function lockChat(tx: Executor, id: string): Promise<void> {
  await tx
    .select({ id: channels.id })
    .from(channels)
    .where(eq(channels.id, id))
    .for("no key update");
}

/** 查出并锁住指定的 Bot。传入 `chatId` 时，也锁住查到的当前负责人。 */
export async function lockChatBots(
  tx: Executor,
  ids: string[],
  chatId?: string,
): Promise<Set<string>> {
  if (ids.length === 0 && chatId === undefined) return new Set();
  const lead =
    chatId === undefined
      ? undefined
      : tx.select({ id: channels.leadBotId }).from(channels).where(eq(channels.id, chatId));
  const rows = await tx
    .select({ id: bots.id })
    .from(bots)
    .where(or(inArray(bots.id, ids), lead && eq(bots.id, lead)))
    .for("key share");
  return new Set(rows.map((row) => row.id));
}

/** 当前团队全部 Bot 的 id 和名称。 */
export async function chatBotNames(db: Executor): Promise<{ id: string; name: string }[]> {
  return db
    .select({ id: bots.id, name: bots.name })
    .from(bots)
    .orderBy(asc(bots.createdAt), asc(bots.id));
}

/** 有没有这个对话。 */
export async function chatExists(db: Executor, id: string): Promise<boolean> {
  const [row] = await db.select({ id: channels.id }).from(channels).where(eq(channels.id, id));
  return row !== undefined;
}

/**
 * 建一个群聊。
 * @param createdBy 建它的成员
 * @returns 新群聊的 id
 */
export async function insertGroupChat(
  db: Executor,
  values: { name: string; createdBy: string; leadBotId?: string | null | undefined },
): Promise<string> {
  const [row] = await db.insert(channels).values(values).returning({ id: channels.id });
  // `insert … returning` 插一行就返回一行。
  return row!.id;
}

/** 更新调用方已锁住的群聊；没传的字段保持原值。 */
export async function updateGroupChat(
  tx: Executor,
  id: string,
  changes: { name?: string | undefined; leadBotId?: string | null | undefined },
): Promise<void> {
  if (changes.name === undefined && changes.leadBotId === undefined) return;
  await tx.update(channels).set(changes).where(eq(channels.id, id));
}

/** 只有显式提交空名单才解除限制。删除 Bot 时外键级联只改名单，保留限制。 */
export async function replaceGroupMembers(
  tx: Executor,
  chatId: string,
  ids: string[],
): Promise<void> {
  await tx
    .update(channels)
    .set({ restrictBots: ids.length > 0 })
    .where(eq(channels.id, chatId));
  await tx.delete(chatMembers).where(eq(chatMembers.channelId, chatId));
  if (ids.length > 0)
    await tx
      .insert(chatMembers)
      .values(ids.map((botId, position) => ({ channelId: chatId, botId, position })));
}

/** 一个对话里有几条消息。 */
export async function countMessages(db: Executor, chatId: string): Promise<number> {
  const [row] = await db
    .select({ n: count() })
    .from(messages)
    .where(eq(messages.channelId, chatId));
  return row?.n ?? 0;
}

/** 把结果发到这个对话的例行任务，按新建的先后（创建时间，同一时刻按 id）。 */
export async function routinesInChat(db: Executor, chatId: string): Promise<RoutineInChat[]> {
  return db
    .select({ id: routines.id, name: routines.name, botId: routines.botId })
    .from(routines)
    .where(eq(routines.channelId, chatId))
    .orderBy(asc(routines.createdAt), asc(routines.id));
}

/** 删掉一个对话：里面的消息、任务、已读记录由外键级联删除。 */
export async function deleteChat(db: Executor, id: string): Promise<void> {
  await db.delete(channels).where(eq(channels.id, id));
}

/** 团队成员共享全部内部对话。只在 channels 中匹配，外部接入位置没有转发权限。 */
export function forwardChats(tx: Executor, ids: string[]) {
  return tx
    .select({
      id: channels.id,
      botId: channels.botId,
      name: sql<string>`coalesce(${channels.name}, ${bots.name})`,
    })
    .from(channels)
    .leftJoin(bots, eq(channels.botId, bots.id))
    .where(inArray(channels.id, ids))
    .for("key share", { of: channels });
}
