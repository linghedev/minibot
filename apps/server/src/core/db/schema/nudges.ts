/** 成员之间的催办。删除原消息只清除跳转目标，双方仍可处理催办。 */
import { index, pgTable, text } from "drizzle-orm/pg-core";
import { users } from "./account.ts";
import { messages } from "./chats.ts";
import { id, time, createdAt } from "./columns.ts";

/** 未处理的催办可由发起人删除，过期状态按提醒时间计算。 */
export const nudges = pgTable(
  "nudges",
  {
    id: id(),
    senderId: text("sender_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    recipientId: text("recipient_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    messageId: text("message_id").references(() => messages.id, { onDelete: "set null" }),
    note: text("note").notNull(),
    remindAt: time("remind_at").notNull(),
    handledAt: time("handled_at"),
    createdAt: createdAt(),
  },
  (t) => [
    index("nudges_sender_idx").on(t.senderId),
    index("nudges_recipient_idx").on(t.recipientId),
  ],
);
