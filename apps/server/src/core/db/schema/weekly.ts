/** 正式周报保留确认时的文字，原消息删除后仍能阅读。 */
import type { WeeklyDraft } from "@minibot/protocol/api";
import { pgTable, date, text, jsonb } from "drizzle-orm/pg-core";
import { id, createdAt } from "./columns.ts";

/** 同一周可以保存多份，后来的报告不会覆盖先前的链接。 */
export const weeklyReports = pgTable("weekly_reports", {
  id: id(),
  start: date("start").notNull(),
  author: text("author").notNull(),
  items: jsonb("items").$type<WeeklyDraft["items"]>().notNull(),
  createdAt: createdAt(),
});
