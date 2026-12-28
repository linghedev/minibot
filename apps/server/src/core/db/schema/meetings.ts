/** 会议原文只在创建时写入。每次审核按整份会议的版本更新条目。 */
import type { MeetingItem } from "@minibot/protocol/api";
import { integer, jsonb, pgTable, text } from "drizzle-orm/pg-core";
import { createdAt, id } from "./columns.ts";

/** 草稿与确认结果共用条目标识，避免重复确认生成副本。 */
export const meetings = pgTable("meeting_notes", {
  id: id(),
  title: text("title").notNull(),
  source: text("source").notNull(),
  createdAt: createdAt(),
  revision: integer("revision").notNull().default(0),
  items: jsonb("items").$type<MeetingItem[]>().notNull(),
});
