/** 催办查询和写入。处理与取消把身份和未处理条件放在同一条写入语句里。 */
import { and, eq, isNull, or, sql } from "drizzle-orm";
import { type Executor, pgErrorCode } from "#core/db/client.ts";
import { channels, messages, nudges } from "#core/db/schema/index.ts";
import { AppError } from "#core/errors.ts";

/** 未处理在前，按提醒时间从早到晚排。 */
export function listNudges(db: Executor, memberId: string) {
  return db
    .select({ item: nudges, chatId: channels.id, botId: channels.botId })
    .from(nudges)
    .leftJoin(messages, eq(messages.id, nudges.messageId))
    .leftJoin(channels, eq(channels.id, messages.channelId))
    .where(or(eq(nudges.senderId, memberId), eq(nudges.recipientId, memberId)))
    .orderBy(sql`${nudges.handledAt} desc nulls first`, nudges.remindAt, nudges.id);
}

/** 成员或原消息被删除时，由外键拒绝创建。 */
export async function insertNudge(db: Executor, row: typeof nudges.$inferInsert) {
  await db
    .insert(nudges)
    .values(row)
    .catch((error: unknown) => {
      if (pgErrorCode(error) === "23503") throw new AppError("not-found", "负责人或原消息不存在");
      throw error;
    });
}

/** 只有成功写入的一方能拿到需要通知的两个成员。 */
export async function finishNudge(db: Executor, id: string, memberId: string, handle: boolean) {
  const query = handle ? db.update(nudges).set({ handledAt: new Date() }) : db.delete(nudges);
  const [row] = await query
    .where(
      and(
        eq(nudges.id, id),
        eq(handle ? nudges.recipientId : nudges.senderId, memberId),
        isNull(nudges.handledAt),
      ),
    )
    .returning();
  return row;
}
