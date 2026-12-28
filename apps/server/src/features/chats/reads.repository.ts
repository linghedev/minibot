/**
 * 未读（D3）的查询：`chat_reads` 表，每个成员每条对话读到哪里。只给 `reads.service.ts` 用。
 *
 * 「一条消息的时间」按它什么时候成为一条完整的新消息算（PRD C-13：Bot 的回复在执行结束、落库时才算）：
 * - 有任务的回复：任务结束了是任务的 `ended_at`；还在执行（含失联）时不算未读，标记已读时按它的 `created_at` 算。
 * - 其余消息：`created_at`。
 * `read_at` 存的是这样算出来的时间，全程在 SQL 里比较，不经过 JS 的 `Date`（库里的时间精确到微秒，转成毫秒会丢精度）。
 */
import type { MessageReceipt } from "@minibot/protocol/api";
import { sql } from "drizzle-orm";
import type { Executor } from "#core/db/client.ts";
import { channels, chatReads, messageReceipts, messages, runs } from "#core/db/schema/index.ts";

/** 一个成员在一条对话上的未读状态：读到的时间（从没读过时是 `null`），有没有未读。 */
export type ReadStateRow = { chatId: string; readAt: Date | null; unread: boolean };

// `db.execute` 不经过表定义的列类型，时间列由驱动给出，可能是 `Date` 也可能是字符串。
type Raw = { chat_id: string; read_at: Date | string | null; unread: boolean };

/**
 * 一个成员在每条对话（或只在 `chatId` 这一条）上的未读状态，一条 SQL 查完，不按对话逐条查。
 * @returns 不存在的对话不在里面
 */
export async function readStateRows(
  db: Executor,
  memberId: string,
  chatId?: string,
): Promise<ReadStateRow[]> {
  // 两个 exists 分开写是为了各自走索引：第一个按 (channel_id, created_at) 找读过之后才发的消息，
  // 第二个找读过之后才做完的任务（回复发出的时间可能早于 read_at）。还在执行的任务两边都不算。
  const rows = await db.execute<Raw>(sql`
    select c.id as chat_id, r.read_at,
      (
        exists (
          select 1 from ${messages} m left join ${runs} t on t.id = m.run_id
          where m.channel_id = c.id
            and (r.read_at is null or m.created_at > r.read_at)
            and not (m.author_kind = 'member' and m.author_id = ${memberId})
            and (t.id is null or t.status <> 'running')
        )
        or exists (
          select 1 from ${runs} t
          where t.channel_id = c.id and t.status <> 'running' and r.read_at is not null and t.ended_at > r.read_at
        )
      ) as unread
    from ${channels} c
    left join ${chatReads} r on r.channel_id = c.id and r.user_id = ${memberId}
    ${chatId === undefined ? sql`` : sql`where c.id = ${chatId}`}
  `);
  return rows.map((row) => ({
    chatId: row.chat_id,
    readAt: row.read_at === null ? null : new Date(row.read_at),
    unread: row.unread,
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

/** 只接受当前对话里其他成员的站内发言。重复上报和跨对话的消息都不会产生新记录。 */
export async function recordSeen(db: Executor, memberId: string, chatId: string, ids: string[]) {
  const rows = await db.execute(sql`
 insert into ${messageReceipts} (message_id,user_id)
 select m.id,${memberId} from ${messages} m
 where m.channel_id = ${chatId} and m.id in ${ids}
 and m.author_kind='member' and m.author_id <> ${memberId} and m.im_source is null
 on conflict do nothing returning message_id`);
  return rows.length > 0;
}

/** 所有团队成员都能查看对话。只向发言本人返回读者的账号，其他人只看到计数。 */
export async function receiptRows(
  db: Executor,
  memberId: string,
  chatId: string,
): Promise<MessageReceipt[]> {
  const rows = await db.execute<{ id: string; count: number; readers: string[] | null }>(sql`
 select m.id, count(*)::int as count,
 case when m.author_id = ${memberId} then array_agg(r.user_id) end as readers
 from ${messages} m join ${messageReceipts} r on m.id=r.message_id
 where m.channel_id=${chatId} group by m.id`);
  return rows.map(({ id, count, readers }) => ({
    messageId: id,
    count,
    ...(readers && { readerIds: readers }),
  }));
}
