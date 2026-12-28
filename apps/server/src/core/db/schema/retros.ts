/** 一次回顾一行，条目和发布状态在同一行锁下更新。保留主持人快照以便账号移除后查阅。 */
import type { RetroEntry } from "@minibot/protocol/api";
import { pgTable, text, integer, boolean, jsonb } from "drizzle-orm/pg-core";
import { id, createdAt } from "./columns.ts";
/** 起止日期是成员填写的自然日，不按服务器时区转换。 */
export const retros = pgTable("sprint_retros", {
  id: id(),
  title: text("title").notNull(),
  start: text("start_day").notNull(),
  end: text("end_day").notNull(),
  hostId: text("host_id").notNull(),
  hostName: text("host_name").notNull(),
  createdAt: createdAt(),
  version: integer("version").default(0).notNull(),
  published: boolean("published").default(false).notNull(),
  entries: jsonb("entries").$type<RetroEntry[]>().notNull().default([]),
});
