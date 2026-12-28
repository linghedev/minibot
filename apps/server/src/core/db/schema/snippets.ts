/** 团队代码片段独立保存正文，删除来源消息只清除链接。 */
import { pgTable, text } from "drizzle-orm/pg-core";
import { messages } from "./chats.ts";
import { id, time } from "./columns.ts";

/** 修改时间决定列表顺序，来源只在新建时设置。 */
export const snippets = pgTable("code_snippets", {
  id: id(),
  title: text("title").notNull(),
  language: text("language").notNull(),
  content: text("content").notNull(),
  description: text("description").notNull(),
  messageId: text("message_id").references(() => messages.id, { onDelete: "set null" }),
  updatedAt: time("updated_at").notNull().defaultNow(),
});
