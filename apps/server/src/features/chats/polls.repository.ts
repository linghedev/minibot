/** 群聊投票的读写。修改前在调用方事务内锁住同一行，避免改票覆盖其他人的选择。 */
import { and, desc, eq } from "drizzle-orm";
import type { Executor } from "#core/db/client.ts";
import { polls } from "#core/db/schema/index.ts";

/** 含选票明细，只能交给服务层和展示层。 */
export type PollRow = typeof polls.$inferSelect;
/** 按发起时间倒序，包含已结束的投票。 */
export function listPolls(db: Executor, channelId: string) {
  return db
    .select()
    .from(polls)
    .where(eq(polls.channelId, channelId))
    .orderBy(desc(polls.createdAt));
}
/** 和群聊通知共用一个事务。 */
export async function insertPoll(tx: Executor, values: typeof polls.$inferInsert) {
  const [row] = await tx.insert(polls).values(values).returning();
  return row!;
}
/** 找不到或属于其他群聊时返回空。 */
export async function lockPoll(tx: Executor, channelId: string, id: string) {
  const [row] = await tx
    .select()
    .from(polls)
    .where(and(eq(polls.channelId, channelId), eq(polls.id, id)))
    .for("update");
  return row;
}
/** 只写入已锁定投票的选票和状态。 */
export async function savePoll(tx: Executor, { id, ballots, closed, published }: PollRow) {
  await tx.update(polls).set({ ballots, closed, published }).where(eq(polls.id, id));
}
