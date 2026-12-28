/** 审批只按双方的成员编号查询，回到原消息所需的地址随列表一起取。 */
import type { CreateApproval, DecideApproval } from "@minibot/protocol/api";
import { and, desc, eq, or } from "drizzle-orm";
import { type Executor, pgConstraint, pgErrorCode } from "#core/db/client.ts";
import { approvals, channels, messages } from "#core/db/schema/index.ts";
import { AppError } from "#core/errors.ts";

/** 最新发起的排在前面，原消息删除后仍返回审批。 */
export async function listApprovals(db: Executor, id: string) {
  return db
    .select({ record: approvals, chatId: messages.channelId, botId: channels.botId })
    .from(approvals)
    .leftJoin(messages, eq(messages.id, approvals.messageId))
    .leftJoin(channels, eq(channels.id, messages.channelId))
    .where(or(eq(approvals.requesterId, id), eq(approvals.approverId, id)))
    .orderBy(desc(approvals.createdAt), desc(approvals.id));
}

/** 外键在写入时确认审批人和消息仍存在。 */
export async function insertApproval(db: Executor, requesterId: string, body: CreateApproval) {
  await db
    .insert(approvals)
    .values({ ...body, requesterId })
    .catch((error: unknown) => {
      if (pgErrorCode(error) !== "23503") throw error;
      throw new AppError(
        "not-found",
        pgConstraint(error)?.includes("message_id") ? "原消息不存在" : "成员不存在",
      );
    });
}

/** 同时收到多个决定时，只有第一笔更新能返回记录。 */
export async function decide(db: Executor, id: string, approverId: string, body: DecideApproval) {
  const [row] = await db
    .update(approvals)
    .set({ ...body, decidedAt: new Date() })
    .where(
      and(
        eq(approvals.id, id),
        eq(approvals.approverId, approverId),
        eq(approvals.status, "pending"),
      ),
    )
    .returning();
  return row;
}

/** 区分已处理与当前成员无权处理的事项。 */
export async function assigned(db: Executor, id: string, approverId: string) {
  const [row] = await db
    .select({ id: approvals.id })
    .from(approvals)
    .where(and(eq(approvals.id, id), eq(approvals.approverId, approverId)));
  return !!row;
}
