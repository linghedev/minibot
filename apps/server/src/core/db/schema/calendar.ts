/** 日历里的待办和内容排期。例行任务由计划推算，不复制到这张表。 */
import { boolean, date, pgTable, text } from "drizzle-orm/pg-core";
import { id } from "./columns.ts";

/** 负责人被移除后保留记录，网页按原标识显示为已移除。 */
export const calendarRecords = pgTable("calendar_records", {
  id: id(),
  title: text("title").notNull(),
  day: date("day").notNull(),
  owner: text("owner").notNull(),
  kind: text("kind", { enum: ["todo", "content"] }).notNull(),
  note: text("note").notNull(),
  done: boolean("done").notNull().default(false),
});
