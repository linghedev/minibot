/** 团队事故。处理记录随事故一起读取，写入前锁住该行。 */
import type { IncidentEntry } from "@minibot/protocol/api";
import { jsonb, pgTable, text } from "drizzle-orm/pg-core";
import { id, time } from "./columns.ts";

/** 负责人和署名是历史信息，移除账号不级联修改。 */
export const incidents = pgTable("incidents", {
  id: id(),
  title: text("title").notNull(),
  occurredAt: time("occurred_at").notNull(),
  impact: text("impact").notNull(),
  description: text("description").notNull(),
  ownerId: text("owner_id").notNull(),
  owner: text("owner").notNull(),
  timeline: jsonb("timeline").$type<IncidentEntry[]>().notNull().default([]),
});
