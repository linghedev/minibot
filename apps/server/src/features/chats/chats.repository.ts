/**
 * 对话（`channels` 表）的查询：列出对话和各自最后一条消息的时间、建群聊、删除群聊前要看的消息条数和例行任务、删除。
 * 对话这个功能的几个 service 共用：对话本身（`chats.service.ts`），以及要先确认对话存在的取消息、标记已读、发消息。
 */
import { asc, count, desc, eq, sql } from "drizzle-orm";
import type { Executor } from "#core/db/client.ts";
import { channels, messages, routines, runs } from "#core/db/schema/index.ts";

/** `channels` 表的一行。`bot_id` 和 `name` 恰好有一个有值（表上的约束）。 */
export type ChatRow = typeof channels.$inferSelect;

/** 对话列表里的一行：对话和它最后一条消息的时间（还没有消息时是 `null`）。 */
export type ChatListRow = Pick<ChatRow, "id" | "botId" | "name"> & {
  lastMessageAt: Date | null;
  preview?: string | null;
  waiting?: boolean | null;
};

/** 把结果发到一个群聊的例行任务。 */
export type RoutineInChat = { id: string; name: string; botId: string };

/** 全部对话，按新建的先后（创建时间，同一时刻按 id），带着各自最后一条消息的时间。 */
export async function listChats(db: Executor): Promise<ChatListRow[]> {
  // 每个对话只按索引取最后一条，工具输出和凭证卡片留在库里。群聊同样需要显示还没有正文的任务状态。
  const last = db
    .select({
      at: messages.createdAt,
      preview: sql<string>`left(coalesce(
      nullif(jsonb_path_query_first(${messages.parts}, '$[*] ? (@.kind == "text" || @.kind == "notice").text') #>> '{}', ''),
      case when ${messages.authorKind} = 'member' then '附件'
           when ${messages.parts} @> '[{"kind":"deliverable"}]' then '交付了文件'
           when ${messages.parts} @> '[{"kind":"machine-changed"}]' then '机器已变更'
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
      lastMessageAt: last.at,
      preview: last.preview,
      waiting: last.waiting,
    })
    .from(channels)
    .leftJoinLateral(last, sql`true`)
    .orderBy(asc(channels.createdAt), asc(channels.id));
}

/** 一个对话；没有时是 `undefined`。 */
export async function findChat(db: Executor, id: string): Promise<ChatRow | undefined> {
  const [row] = await db.select().from(channels).where(eq(channels.id, id));
  return row;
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
  values: { name: string; createdBy: string },
): Promise<string> {
  const [row] = await db.insert(channels).values(values).returning({ id: channels.id });
  // `insert … returning` 插一行就返回一行。
  return row!.id;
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
