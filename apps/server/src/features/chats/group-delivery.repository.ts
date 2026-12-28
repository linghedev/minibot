/**
 * 群消息先交给成员，再按群等待 Bot 接话。等待标记与原消息同时提交。
 * 出错时只改原消息的说明，不能用某位 Bot 的名义发言。
 */
import { eq, sql } from "drizzle-orm";
import type { Part } from "@minibot/protocol/api";
import type { Db, Executor } from "#core/db/client.ts";
import { messages, pendingGroupMessages } from "#core/db/schema/index.ts";

/** 通过消息写入的事务登记，群被删除时随消息清理。 */
export async function markGroupPending(tx: Executor, messageId: string) {
  await tx.insert(pendingGroupMessages).values({ messageId });
}

/** 成功时只移除标记。中断时同事务追加原因，返回要广播的段落位置。 */
export async function finishGroupDelivery(db: Db, messageId: string, notice?: string) {
  if (!notice) {
    await db.delete(pendingGroupMessages).where(eq(pendingGroupMessages.messageId, messageId));
    return;
  }
  return db.transaction(async (tx) => {
    const removed = await tx
      .delete(pendingGroupMessages)
      .where(eq(pendingGroupMessages.messageId, messageId))
      .returning();
    if (!removed.length) return;
    const part: Part = { kind: "notice", text: notice };
    const [result] = await tx
      .update(messages)
      .set({ parts: sql`${messages.parts} || ${JSON.stringify([part])}::jsonb` })
      .where(eq(messages.id, messageId))
      .returning({
        chatId: messages.channelId,
        index: sql<number>`jsonb_array_length(${messages.parts})-1`,
      });
    if (result) return { ...result, part };
  });
}

/** 在接收新请求前调用。过期时不能确定任务是否已经下发，保留已执行的部分供成员核对。 */
export async function interruptGroupDeliveries(db: Db) {
  const rows = await db.select().from(pendingGroupMessages);
  for (const row of rows) {
    await finishGroupDelivery(db, row.messageId, "服务重启时接话中断，请核对已有回复后再点名。");
  }
}
