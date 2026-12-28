/** 片段列表按最近修改排序，来源地址随消息一起查询。 */
import { desc, eq, getTableColumns } from "drizzle-orm";
import type { CreateSnippetBody } from "@minibot/protocol/api";
import { type Executor, pgErrorCode } from "#core/db/client.ts";
import { channels, messages, snippets } from "#core/db/schema/index.ts";
import { AppError } from "#core/errors.ts";

/** 手动创建和来源已删除的片段都没有对话地址。 */
export function listSnippets(db: Executor) {
  return db
    .select({ ...getTableColumns(snippets), chatId: messages.channelId, botId: channels.botId })
    .from(snippets)
    .leftJoin(messages, eq(snippets.messageId, messages.id))
    .leftJoin(channels, eq(messages.channelId, channels.id))
    .orderBy(desc(snippets.updatedAt), snippets.id);
}
/** 保存时原对话可能刚被删除。 */
export async function addSnippet(db: Executor, body: CreateSnippetBody) {
  try {
    await db.insert(snippets).values(body);
  } catch (error) {
    if (pgErrorCode(error) === "23503") throw new AppError("not-found", "原消息已不存在");
    throw error;
  }
}
/** 返回实际修改的行数。 */
export async function editSnippet(
  db: Executor,
  id: string,
  body: Omit<CreateSnippetBody, "messageId">,
) {
  return (
    await db
      .update(snippets)
      .set({ ...body, updatedAt: new Date() })
      .where(eq(snippets.id, id))
      .returning({ id: snippets.id })
  ).length;
}
/** 返回实际删除的行数。 */
export async function removeSnippet(db: Executor, id: string) {
  return (await db.delete(snippets).where(eq(snippets.id, id)).returning({ id: snippets.id }))
    .length;
}
