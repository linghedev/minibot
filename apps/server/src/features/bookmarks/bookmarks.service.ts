/** 成员共用一份列表，写入成功后才通知所有在线成员。 */
import type { Bookmark, BookmarkBody, CreateBookmarkBody } from "@minibot/protocol/api";
import type { Db } from "#core/db/client.ts";
import type { Events } from "#core/ws/events.ts";
import { AppError } from "#core/errors.ts";
import {
  listBookmarks,
  insertBookmark,
  deleteBookmark,
  updateBookmark,
} from "./bookmarks.repository.ts";

/** 其他成员已经删除书签时返回明确的错误。 */
export function createBookmarksService({ db, events }: { db: Db; events: Events }) {
  function changed(rows: { id: string }[]) {
    if (!rows.length) throw new AppError("not-found", "书签已删除");
    events.publish({ type: "changed", resource: "bookmarks" });
  }
  return {
    async list(): Promise<Bookmark[]> {
      return (await listBookmarks(db)).map(({ messageId, chatId, botId, ...fields }) => ({
        ...fields,
        source: messageId && chatId ? { messageId, chatId, botId } : null,
      }));
    },
    async create(body: CreateBookmarkBody) {
      const row = await insertBookmark(db, body);
      changed([row]);
      return row;
    },
    async update(id: string, body: BookmarkBody) {
      changed(await updateBookmark(db, id, body));
    },
    async remove(id: string) {
      changed(await deleteBookmark(db, id));
    },
  };
}
