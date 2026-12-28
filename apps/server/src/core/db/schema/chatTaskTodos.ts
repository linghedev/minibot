/** 团队待办独立于来源和执行对话保存。只有等待回写时才保留执行任务编号。 */
import { sql } from "drizzle-orm";
import { pgTable, text, check, date } from "drizzle-orm/pg-core";
import { id, createdAt } from "./columns.ts";
import { users } from "./account.ts";
import { bots } from "./bots.ts";
import { messages, runs } from "./chats.ts";

/** 截止日期按日记录，成员离开后待办回到未分配。 */
export const chatTaskTodos = pgTable(
  "chat_todos",
  {
    id: id(),
    createdAt: createdAt(),
    title: text("title").notNull(),
    messageId: text("message_id").references(() => messages.id, { onDelete: "set null" }),
    ownerId: text("owner_id").references(() => users.id, { onDelete: "set null" }),
    due: date("due"),
    status: text("status", { enum: ["pending", "doing", "done"] })
      .notNull()
      .default("pending"),
    link: text("link"),
    botId: text("bot_id").references(() => bots.id, { onDelete: "set null" }),
    runId: text("run_id")
      .unique()
      .references(() => runs.id, { onDelete: "set null" }),
    replyId: text("reply_id").references(() => messages.id, { onDelete: "set null" }),
    result: text("result"),
  },
  (t) => [check("chat_todos_status_check", sql`${t.status} in ('pending','doing','done')`)],
);
