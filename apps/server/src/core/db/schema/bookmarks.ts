/** 团队共享书签。删除对话时仅清除消息引用，保留整理过的链接。 */
import { pgTable, text } from "drizzle-orm/pg-core";
import { messages } from "./chats.ts";
import { createdAt, id } from "./columns.ts";

/** 分类直接存名称，最后一条书签移走后该分类自然消失。 */
export const bookmarks = pgTable("bookmarks", {
  id: id(),
  title: text("title").notNull(),
  url: text("url").notNull(),
  description: text("description").notNull(),
  category: text("category").notNull(),
  messageId: text("message_id").references(() => messages.id, { onDelete: "set null" }),
  createdAt: createdAt(),
});
