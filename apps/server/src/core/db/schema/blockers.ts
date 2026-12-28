/** 团队阻塞独立保留，移除成员或删除对话只清空对应引用。 */
import { pgTable, text } from "drizzle-orm/pg-core";
import { users } from "./account.ts";
import { messages } from "./chats.ts";
import { id, createdAt, time } from "./columns.ts";

/** 解除时间为空表示仍在处理。 */
export const blockers = pgTable("blockers", {
  id: id(),
  problem: text("problem").notNull(),
  impact: text("impact").notNull(),
  ownerId: text("owner_id").references(() => users.id, { onDelete: "set null" }),
  messageId: text("message_id").references(() => messages.id, { onDelete: "set null" }),
  createdAt: createdAt(),
  resolvedAt: time("resolved_at"),
  result: text("result"),
});
