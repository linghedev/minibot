/** 团队决策独立于对话保存。删除原消息只断开来源，替代关系始终保留。 */
import { type AnyPgColumn, pgTable, text } from "drizzle-orm/pg-core";
import { messages } from "./chats.ts";
import { createdAt, id, time } from "./columns.ts";

/** 每行都是成员确认过的快照，推翻只追加替代记录的编号和时间。 */
export const decisions = pgTable("team_decisions", {
  id: id(),
  project: text("project").notNull(),
  conclusion: text("conclusion").notNull(),
  reason: text("reason").notNull(),
  maker: text("maker").notNull(),
  links: text("links").array().notNull(),
  messageId: text("message_id").references(() => messages.id, { onDelete: "set null" }),
  confirmedBy: text("confirmed_by").notNull(),
  createdAt: createdAt(),
  replacedBy: text("replaced_by").references((): AnyPgColumn => decisions.id),
  replacedAt: time("replaced_at"),
});
