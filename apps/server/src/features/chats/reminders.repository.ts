/** 个人消息提醒的查询。所有操作都带成员条件，摘要从原消息现取。 */
import { and, eq, sql } from "drizzle-orm";
import type { Executor } from "#core/db/client.ts";
import { channels, messages, messageReminders } from "#core/db/schema/index.ts";

/** 按提醒时间从早到晚返回，包括尚未确认的到期提醒。 */
export function reminderRows(db: Executor, userId: string) {
  return db
    .select({
      messageId: messages.id,
      chatId: channels.id,
      botId: channels.botId,
      parts: messages.parts,
      dueAt: messageReminders.dueAt,
    })
    .from(messageReminders)
    .innerJoin(messages, eq(messages.id, messageReminders.messageId))
    .innerJoin(channels, eq(channels.id, messages.channelId))
    .where(eq(messageReminders.userId, userId))
    .orderBy(messageReminders.dueAt, messages.id);
}

/** 只为仍存在的消息设置提醒。消息已删除时返回 false。 */
export async function saveReminder(db: Executor, userId: string, messageId: string, dueAt: number) {
  const rows = await db.execute(sql`
 insert into ${messageReminders} (user_id,message_id,due_at)
 select ${userId}, id, ${new Date(dueAt).toISOString()}::timestamptz from ${messages} where id=${messageId}
 on conflict (user_id,message_id) do update set due_at=excluded.due_at
 returning message_id`);
  return rows.length > 0;
}

/** 已取消时重复操作也成功。 */
export async function removeReminder(db: Executor, userId: string, messageId: string) {
  await db
    .delete(messageReminders)
    .where(and(eq(messageReminders.userId, userId), eq(messageReminders.messageId, messageId)));
}
