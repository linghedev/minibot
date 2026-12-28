/** 从消息定位原讨论。替代操作按固定顺序锁住两条记录，避免并发产生循环。 */
import { and, desc, eq, getTableColumns, inArray, isNull, sql } from "drizzle-orm";
import type { DecisionInput } from "@minibot/protocol/api";
import type { Executor } from "#core/db/client.ts";
import { channels, decisions, messages, users } from "#core/db/schema/index.ts";

/** 读取截至指定消息的最近六条，最新的在前。 */
export async function discussion(db: Executor, id: string) {
  const [end] = await db.select().from(messages).where(eq(messages.id, id));
  if (!end) return [];
  return db
    .select({ parts: messages.parts, author: users.name, project: channels.name })
    .from(messages)
    .innerJoin(channels, eq(messages.channelId, channels.id))
    .leftJoin(users, and(eq(messages.authorKind, "member"), eq(messages.authorId, users.id)))
    .where(
      and(
        eq(messages.channelId, end.channelId),
        sql`(${messages.createdAt},${messages.id}) <= (select created_at,id from messages where id=${id})`,
      ),
    )
    .orderBy(desc(messages.createdAt), desc(messages.id))
    .limit(6);
}
/** 原对话被删除时，左连接保留决策本身。 */
export function listDecisions(db: Executor, active: boolean) {
  return db
    .select({ ...getTableColumns(decisions), chatId: channels.id, botId: channels.botId })
    .from(decisions)
    .leftJoin(messages, eq(messages.id, decisions.messageId))
    .leftJoin(channels, eq(channels.id, messages.channelId))
    .where(active ? isNull(decisions.replacedBy) : undefined)
    .orderBy(desc(decisions.createdAt), desc(decisions.id));
}
/** 保存前锁住来源，避免和删除对话交错。 */
export async function insertDecision(db: Executor, input: DecisionInput, confirmedBy: string) {
  const [source] = await db
    .select({ id: messages.id })
    .from(messages)
    .where(eq(messages.id, input.messageId))
    .for("key share");
  if (!source) return false;
  await db.insert(decisions).values({ ...input, confirmedBy });
  return true;
}
/** 只能在事务内调用，两条不同记录都仍然有效时才写入。 */
export async function replaceDecision(db: Executor, id: string, replacedBy: string) {
  const rows = await db
    .select()
    .from(decisions)
    .where(inArray(decisions.id, [id, replacedBy]))
    .orderBy(decisions.id)
    .for("update");
  if (rows.length !== 2 || rows.some((r) => r.replacedBy)) return false;
  await db
    .update(decisions)
    .set({ replacedBy, replacedAt: new Date() })
    .where(eq(decisions.id, id));
  return true;
}
