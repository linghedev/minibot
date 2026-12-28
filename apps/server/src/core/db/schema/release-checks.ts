/** 检查项只随清单一起读取，按显示顺序存入同一行，版本号用于检测并发修改。 */
import type { ReleaseItem } from "@minibot/protocol/api";
import { date, integer, jsonb, pgTable, text, timestamp } from "drizzle-orm/pg-core";

/** 全团队共享，结束后保留完整清单。 */
export const releaseChecks = pgTable("release_checks", {
  id: text("id").primaryKey(),
  title: text("title").notNull(),
  date: date("planned_date").notNull(),
  revision: integer("revision").notNull().default(0),
  items: jsonb("items").$type<ReleaseItem[]>().notNull(),
  finishedAt: timestamp("finished_at", { withTimezone: true }),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
});
