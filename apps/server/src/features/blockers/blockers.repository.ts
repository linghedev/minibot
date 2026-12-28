/** 查询阻塞及其来源，写入时由外键校验成员和消息。 */
import type { CreateBlocker } from "@minibot/protocol/api";
import { and, desc, eq, isNull, sql } from "drizzle-orm";
import { type Executor, pgConstraint } from "#core/db/client.ts";
import { blockers, channels, messages } from "#core/db/schema/index.ts";
import { AppError } from "#core/errors.ts";

/** 处理中按创建时间倒序，已解除按解除时间倒序。 */
export async function listBlockers(db: Executor) {
  return db
    .select({ item: blockers, chatId: channels.id, botId: channels.botId })
    .from(blockers)
    .leftJoin(messages, eq(messages.id, blockers.messageId))
    .leftJoin(channels, eq(channels.id, messages.channelId))
    .orderBy(desc(blockers.resolvedAt), desc(blockers.createdAt), blockers.id);
}

/** 对话或成员已删除时返回具体原因。 */
export async function addBlocker(db: Executor, body: CreateBlocker) {
  await db
    .insert(blockers)
    .values(body)
    .catch((error: unknown) => {
      switch (pgConstraint(error)) {
        case "blockers_owner_id_users_id_fk":
          throw new AppError("not-found", "没有这个跟进人");
        case "blockers_message_id_messages_id_fk":
          throw new AppError("not-found", "原消息不存在");
        default:
          throw error;
      }
    });
}

/** 并发解除只保留第一次的结果。 */
export async function resolveBlocker(db: Executor, id: string, result: string | null) {
  const rows = await db
    .update(blockers)
    .set({ result, resolvedAt: sql`now()` })
    .where(and(eq(blockers.id, id), isNull(blockers.resolvedAt)))
    .returning({ id: blockers.id });
  if (!rows.length) {
    const [row] = await db.select({ id: blockers.id }).from(blockers).where(eq(blockers.id, id));
    if (!row) throw new AppError("not-found", "没有这条阻塞");
    throw new AppError("conflict", "这条阻塞已解除");
  }
}
