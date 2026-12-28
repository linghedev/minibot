/** 书签按创建时间倒序读取，来源对话从消息关联取得。 */
import type { BookmarkBody, CreateBookmarkBody } from "@minibot/protocol/api";
import { desc, eq } from "drizzle-orm";
import { pgErrorCode, type Executor } from "#core/db/client.ts";
import { bookmarks, channels, messages } from "#core/db/schema/index.ts";
import { AppError } from "#core/errors.ts";

/** 未关联消息的书签也保留在结果中。 */
export function listBookmarks(db: Executor) {
  return db
    .select({
      id: bookmarks.id,
      title: bookmarks.title,
      url: bookmarks.url,
      description: bookmarks.description,
      category: bookmarks.category,
      messageId: messages.id,
      chatId: messages.channelId,
      botId: channels.botId,
    })
    .from(bookmarks)
    .leftJoin(messages, eq(messages.id, bookmarks.messageId))
    .leftJoin(channels, eq(channels.id, messages.channelId))
    .orderBy(desc(bookmarks.createdAt), desc(bookmarks.id));
}
/** 外键同时检查原消息在写入时是否仍存在。 */
export async function insertBookmark(db: Executor, body: CreateBookmarkBody) {
  const [row] = await db
    .insert(bookmarks)
    .values(body)
    .returning({ id: bookmarks.id })
    .catch((error: unknown) => {
      if (pgErrorCode(error) === "23503") throw new AppError("not-found", "原消息已删除");
      throw error;
    });
  return row!;
}
/** 返回实际修改的编号，空数组表示已删除。 */
export function updateBookmark(db: Executor, id: string, body: BookmarkBody) {
  return db.update(bookmarks).set(body).where(eq(bookmarks.id, id)).returning({ id: bookmarks.id });
}
/** 只删除书签，保留消息。 */
export function deleteBookmark(db: Executor, id: string) {
  return db.delete(bookmarks).where(eq(bookmarks.id, id)).returning({ id: bookmarks.id });
}
