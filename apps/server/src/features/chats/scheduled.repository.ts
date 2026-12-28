/** 定时消息按成员隔离。到期查询只取快照，真正写入消息时再核对发送时间和状态。 */
import { and, eq, isNull, lte } from "drizzle-orm";
import type { Executor } from "#core/db/client.ts";
import { scheduledMessages as schedules, channels, bots } from "#core/db/schema/index.ts";
import { AppError } from "#core/errors.ts";

type Row = typeof schedules.$inferSelect;

/** 记录目标快照，删除群聊或 Bot 后仍可辨认。 */
export async function saveSchedule(
  db: Executor,
  input: Omit<typeof schedules.$inferInsert, "target">,
) {
  const [chat] = await db
    .select({ group: channels.name, bot: bots.name })
    .from(channels)
    .leftJoin(bots, eq(bots.id, channels.botId))
    .where(eq(channels.id, input.chatId));
  if (!chat) throw new AppError("not-found", "没有这个对话");
  await db.insert(schedules).values({ ...input, target: chat.group ?? chat.bot! });
}

/** 只取当前成员自己的草稿。 */
export function memberSchedules(db: Executor, memberId: string) {
  return db
    .select()
    .from(schedules)
    .where(eq(schedules.memberId, memberId))
    .orderBy(schedules.sendAt);
}

/** 改期也能重试失败的消息。不给时间时取消。 */
export async function changeSchedule(db: Executor, memberId: string, id: string, sendAt?: Date) {
  const owned = and(eq(schedules.id, id), eq(schedules.memberId, memberId));
  const action = sendAt
    ? db.update(schedules).set({ sendAt, failure: null })
    : db.delete(schedules);
  if (!(await action.where(owned).returning()).length)
    throw new AppError("not-found", "这条定时消息已发送或已取消");
}

/** 每轮分批处理，失败后等待成员决定是否改期。 */
export function dueSchedules(db: Executor, now: Date) {
  return db
    .select()
    .from(schedules)
    .where(and(isNull(schedules.failure), lte(schedules.sendAt, now)))
    .orderBy(schedules.sendAt)
    .limit(50);
}

function unchanged(row: Row) {
  return and(eq(schedules.id, row.id), eq(schedules.sendAt, row.sendAt), isNull(schedules.failure));
}

/** 与消息写入共用事务。取消或改期先完成时，阻止旧快照继续发送。 */
export async function consumeSchedule(tx: Executor, row: Row) {
  if (!(await tx.delete(schedules).where(unchanged(row)).returning({ id: schedules.id })).length)
    throw new AppError("conflict", "定时消息已变更");
}

/** 发送后才发生的错误不会重新创建定时消息。 */
export async function failSchedule(db: Executor, row: Row, failure: string) {
  await db.update(schedules).set({ failure }).where(unchanged(row));
}
