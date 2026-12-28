/** 全团队共享的待办。删除关联对象时保留待办，清掉失效的引用。 */
import { sql } from "drizzle-orm";
import { pgTable, text, check, date } from "drizzle-orm/pg-core";
import type { KanbanTodo } from "@minibot/protocol/api";
import { id, createdAt } from "./columns.ts";
import { users } from "./account.ts";
import { bots } from "./bots.ts";
import { channels, messages } from "./chats.ts";

/** 成员和 Bot 分列引用，处理结果独立于当前负责人。 */
export const kanbanTodos = pgTable(
  "todos",
  {
    id: id(),
    createdAt: createdAt(),
    title: text("title").notNull(),
    description: text("description").notNull(),
    project: text("project").notNull(),
    status: text("status").$type<KanbanTodo["status"]>().notNull(),
    due: date("due"),
    memberId: text("member_id").references(() => users.id, { onDelete: "set null" }),
    botId: text("bot_id").references(() => bots.id, { onDelete: "set null" }),
    sourceId: text("source_id").references(() => channels.id, { onDelete: "set null" }),
    resultBotId: text("result_bot_id").references(() => bots.id, { onDelete: "set null" }),
    messageId: text("message_id").references(() => messages.id, { onDelete: "set null" }),
  },
  (t) => [
    check("todos_owner", sql`${t.memberId} is null or ${t.botId} is null`),
    check("todos_status", sql`${t.status} in ('open','doing','done')`),
  ],
);
