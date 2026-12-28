/**
 * 未读（D3）的查询：`chat_reads` 表记录每个成员在每条对话读到哪里。加入群聊和标记已读用同一套时间比较。
 *
 * 「一条消息的时间」按它什么时候成为一条完整的新消息算（PRD C-13：Bot 的回复在执行结束、落库时才算）：
 * - 有任务的回复：任务结束了是任务的 `ended_at`；还在执行（含失联）时不算未读，标记已读时按它的 `created_at` 算。
 * - 其余消息：`created_at`。
 * `read_at` 存的是这样算出来的时间，全程在 SQL 里比较，不经过 JS 的 `Date`（库里的时间精确到微秒，转成毫秒会丢精度）。
 */
import { inArray, sql } from "drizzle-orm";
import type { Executor } from "#core/db/client.ts";
import { channels, chatReads, chatUsers, messages, runs, users } from "#core/db/schema/index.ts";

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
      c.restrict_users = (cu.user_id is not null) and (
        exists (
          select 1 from ${messages} m left join ${runs} t on t.id = m.run_id
          where m.channel_id = c.id
            and (progress.since is null or m.created_at > progress.since)
            and not (m.author_kind = 'member' and m.author_id = ${memberId})
            and (t.id is null or t.status <> 'running')
        )
        or exists (
          select 1 from ${runs} t
          where t.channel_id = c.id and t.status <> 'running' and t.ended_at > progress.since
        )
      ) as unread
    from ${channels} c
    join ${users} viewer on viewer.id = ${memberId}
    left join ${chatReads} r on r.channel_id = c.id and r.user_id = ${memberId}
    left join ${chatUsers} cu on cu.channel_id = c.id and cu.user_id = ${memberId}
    -- 新账号自动加入全员群，注册前已完成的消息不提醒。
    cross join lateral (
      select greatest(r.read_at, case when c.bot_id is null then viewer.created_at end) as since
    ) progress
    ${chatId === undefined ? sql`` : sql`where c.id = ${chatId}`}
  `);
  return rows.map((row) => ({
    chatId: row.chat_id,
    readAt: row.read_at === null ? null : new Date(row.read_at),
    unread: row.unread,
  }));
}

/**
 * 标记读到 `messageId` 那条（含）。加入群聊时省略消息编号，给本次加入的人标到最新一条，空群不写记录。
 * 取显示顺序中截至该条的最大完成时间，排在前面、后来才做完的回复也算读过。
 * 并发的两次标记由 upsert 的条件保证结果是较晚的那个。
 */
export async function upsertRead(
  db: Executor,
  memberIds: string[],
  chatId: string,
  messageId?: string,
): Promise<void> {
  if (!memberIds.length) return;
  await db.execute(sql`
    insert into ${chatReads} (user_id, channel_id, message_id, read_at)
    select ${users.id}, ${chatId}, progress.id, progress.read_at
    from ${users} cross join (
      select target.id, max(
        case when t.status <> 'running' and t.ended_at is not null then t.ended_at else m.created_at end
      ) as read_at
      from ${messages} m
      left join ${runs} t on t.id = m.run_id
      cross join (
        select id, created_at from ${messages} where channel_id = ${chatId}
        ${messageId === undefined ? sql`order by created_at desc, id desc limit 1` : sql`and id = ${messageId}`}
      ) target
      where m.channel_id = ${chatId} and (m.created_at, m.id) <= (target.created_at, target.id)
      group by target.id
    ) progress
    where ${inArray(users.id, memberIds)}
    on conflict (user_id, channel_id) do update
      set read_at = excluded.read_at, message_id = excluded.message_id
      where ${chatReads}.read_at < excluded.read_at
  `);
}
