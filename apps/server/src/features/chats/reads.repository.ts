/**
 * 未读（D3）的查询：`chat_reads` 表，每个成员每条对话读到哪里。只给 `reads.service.ts` 用。
 *
 * 「一条消息的时间」按它什么时候成为一条完整的新消息算（PRD C-13：Bot 的回复在执行结束、落库时才算）：
 * - 有任务的回复：任务结束了是任务的 `ended_at`；还在执行（含失联）时不算未读，标记已读时按它的 `created_at` 算。
 * - 其余消息：`created_at`。
 * `read_at` 存的是这样算出来的时间，全程在 SQL 里比较，不经过 JS 的 `Date`（库里的时间精确到微秒，转成毫秒会丢精度）。
 */
import { findMentions } from "@minibot/protocol/api";
import { sql } from "drizzle-orm";
import type { Executor } from "#core/db/client.ts";
import { channels, chatReads, messages, runs, users } from "#core/db/schema/index.ts";

/** 一个成员在一条对话上的未读状态：读到的时间（从没读过时是 `null`），有没有未读。 */
export type ReadStateRow = {
  chatId: string;
  readAt: Date | null;
  unreadCount: number;
  mentioned: boolean;
};

// `db.execute` 不经过表定义的列类型，时间列由驱动给出，可能是 `Date` 也可能是字符串。
type Raw = {
  chat_id: string;
  read_at: Date | string | null;
  total: number;
  name: string;
  candidates: string[][] | null;
};

/**
 * 一个成员在每条对话（或只在 `chatId` 这一条）上的未读状态，一条 SQL 查完，不按对话逐条查。
 * @returns 不存在的对话不在里面
 */
export async function readStateRows(
  db: Executor,
  memberId: string,
  chatId?: string,
): Promise<ReadStateRow[]> {
  // 按消息计数，回复跨过已读时间才结束也只算一次。只取含 @ 的成员正文，沿用协议里的名称匹配规则。
  const rows = await db.execute<Raw>(sql`
    select c.id as chat_id, r.read_at, u.name, pending.total, pending.candidates
    from ${channels} c
    join ${users} u on u.id = ${memberId}
    left join ${chatReads} r on r.channel_id = c.id and r.user_id = u.id
    cross join lateral (
      select count(*)::int as total,
        jsonb_agg(jsonb_path_query_array(m.parts, '$[*] ? (@.kind == "text").text'))
          filter (where m.author_kind = 'member' and m.parts::text like '%@%') as candidates
      from ${messages} m left join ${runs} t on t.id = m.run_id
      where m.channel_id = c.id
        and not (m.author_kind = 'member' and m.author_id = u.id)
        and (t.id is null or t.status <> 'running')
        and (r.read_at is null or coalesce(t.ended_at, m.created_at) > r.read_at)
    ) pending
    ${chatId === undefined ? sql`` : sql`where c.id = ${chatId}`}
  `);
  return rows.map((row) => ({
    chatId: row.chat_id,
    readAt: row.read_at === null ? null : new Date(row.read_at),
    unreadCount: row.total,
    mentioned:
      row.candidates?.some((parts) =>
        parts.some((text) => findMentions(text, [{ id: memberId, name: row.name }]).length > 0),
      ) ?? false,
  }));
}

/**
 * 把一个成员在一条对话里读到 `messageId` 那条（含），只往后推：把按显示顺序排在它之前（含）的全部消息的时间取最大值，
 * 所以排在前面、后来才做完的回复也算读过。调用方先确认对话存在、消息在这个对话里。
 * 并发的两次标记由 upsert 的条件保证结果是较晚的那个。
 */
export async function upsertRead(
  db: Executor,
  memberId: string,
  chatId: string,
  messageId: string,
): Promise<void> {
  await db.execute(sql`
    insert into ${chatReads} (user_id, channel_id, message_id, read_at)
    select ${memberId}, ${chatId}, ${messageId}, max(
      case when t.id is not null and t.status <> 'running' and t.ended_at is not null then t.ended_at else m.created_at end
    )
    from ${messages} m
    left join ${runs} t on t.id = m.run_id
    join ${messages} target on target.id = ${messageId}
    where m.channel_id = ${chatId} and (m.created_at, m.id) <= (target.created_at, target.id)
    on conflict (user_id, channel_id) do update
      set read_at = excluded.read_at, message_id = excluded.message_id
      where ${chatReads}.read_at < excluded.read_at
  `);
}
