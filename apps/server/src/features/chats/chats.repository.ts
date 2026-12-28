/**
 * 对话的查询：列出对话和各自最后一条消息的时间、读写群聊设置、删除群聊前要看的消息条数和例行任务、删除。
 * 对话这个功能的几个 service 共用：对话本身（`chats.service.ts`），以及要先确认对话存在的取消息、标记已读、发消息。
 */
import { and, asc, count, desc, eq, getTableColumns, inArray, or, sql } from "drizzle-orm";
import type { Executor } from "#core/db/client.ts";
import {
  bots,
  channels,
  chatMembers,
  chatUsers,
  messages,
  routines,
  runs,
  users,
} from "#core/db/schema/index.ts";

/** 对话和有序名单。限定人员时 `userIds` 是参与者，否则是已退出的成员。 */
export type ChatRow = typeof channels.$inferSelect & { memberBotIds: string[]; userIds: string[] };

/** 对话列表里的一行：对话和它最后一条消息的时间（还没有消息时是 `null`）。 */
export type ChatListRow = Pick<
  ChatRow,
  | "id"
  | "botId"
  | "name"
  | "memberBotIds"
  | "leadBotId"
  | "restrictBots"
  | "restrictUsers"
  | "userIds"
  | "autoReply"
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
  const people = db
    .select({ id: chatUsers.userId })
    .from(chatUsers)
    .where(eq(chatUsers.channelId, channels.id))
    .orderBy(asc(chatUsers.position));
  return {
    memberBotIds: sql<string[]>`array(${members})`,
    userIds: sql<string[]>`array(${people})`,
  };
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
      restrictUsers: channels.restrictUsers,
      autoReply: channels.autoReply,
      ...memberIds(db),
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
    .select({ ...getTableColumns(channels), ...memberIds(db) })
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

/** 校验人员名单时防止账号被同时删除。恢复全员时不传编号，返回当前团队的全部成员。 */
export async function lockChatUsers(tx: Executor, ids?: string[]): Promise<string[]> {
  const rows = await tx
    .select({ id: users.id })
    .from(users)
    .where(ids === undefined ? undefined : inArray(users.id, ids))
    .for("key share");
  return rows.map(({ id }) => id);
}

/** 只读点名所需的编号和当前姓名。 */
export async function chatUserNames(db: Executor): Promise<{ id: string; name: string }[]> {
  return db.select({ id: users.id, name: users.name }).from(users);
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
  values: Pick<
    typeof channels.$inferInsert,
    "name" | "createdBy" | "leadBotId" | "autoReply" | "restrictBots" | "restrictUsers"
  >,
): Promise<string> {
  const [row] = await db.insert(channels).values(values).returning({ id: channels.id });
  // `insert … returning` 插一行就返回一行。
  return row!.id;
}

/** 更新调用方已锁住的群聊；没传的字段保持原值。 */
export async function updateGroupChat(
  tx: Executor,
  id: string,
  changes: Pick<
    typeof channels.$inferInsert,
    "name" | "leadBotId" | "autoReply" | "restrictBots" | "restrictUsers"
  >,
): Promise<void> {
  if (Object.values(changes).every((value) => value === undefined)) return;
  await tx.update(channels).set(changes).where(eq(channels.id, id));
}

/** 替换 Bot 名单，是否限制 Bot 由对话单独记录。 */
export async function replaceGroupMembers(
  tx: Executor,
  chatId: string,
  ids: string[],
): Promise<void> {
  await tx.delete(chatMembers).where(eq(chatMembers.channelId, chatId));
  if (ids.length > 0)
    await tx
      .insert(chatMembers)
      .values(ids.map((botId, position) => ({ channelId: chatId, botId, position })));
}

/** 编辑群聊人员时按提交顺序替换名单，开放给全员时清除之前的记录。 */
export async function replaceChatUsers(tx: Executor, chatId: string, ids: string[]): Promise<void> {
  await tx.delete(chatUsers).where(eq(chatUsers.channelId, chatId));
  if (ids.length)
    await tx
      .insert(chatUsers)
      .values(ids.map((userId, position) => ({ channelId: chatId, userId, position })));
}

/** 调用方持有群聊行锁，只改当前成员。删除账号后序号可能不连续，新增时从最大序号继续。 */
export async function setChatUser(
  tx: Executor,
  channelId: string,
  userId: string,
  listed: boolean,
): Promise<void> {
  if (listed) {
    const position = sql<number>`(select coalesce(max(position), -1) + 1 from ${chatUsers} where channel_id = ${channelId})`;
    await tx.insert(chatUsers).values({ channelId, userId, position });
  } else {
    await tx
      .delete(chatUsers)
      .where(and(eq(chatUsers.channelId, channelId), eq(chatUsers.userId, userId)));
  }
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
