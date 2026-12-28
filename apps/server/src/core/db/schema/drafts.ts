/** 确认前的外发快照与处理记录。外部地址只保留发送队列需要的编号。 */
import { pgTable, text, jsonb } from "drizzle-orm/pg-core";
import type { DocArgs } from "@minibot/protocol";
import type { DraftPolicy, OutboundDraft, DraftEvent } from "@minibot/protocol/api";
import { bots } from "./bots.ts";
import { createdAt, id } from "./columns.ts";
import type { imDeliveries } from "./im.ts";

/** 未设置时三类都先确认。 */
export const draftPolicies = pgTable("draft_policies", {
  botId: text("bot_id")
    .primaryKey()
    .references(() => bots.id, { onDelete: "cascade" }),
  policy: jsonb("policy").$type<DraftPolicy>().notNull(),
});
/** 每次重新起草分配独立会话，迟到的结果不能覆盖新版本。 */
export const outboundDrafts = pgTable("outbound_drafts", {
  id: id(),
  key: text("logical_key").notNull().unique(),
  runId: text("run_id").notNull(),
  botId: text("bot_id").notNull(),
  botName: text("bot_name").notNull(),
  chatId: text("chat_id").notNull(),
  chatName: text("chat_name"),
  kind: text("kind").$type<keyof DraftPolicy>().notNull(),
  target: text("target").notNull(),
  text: text("text").notNull(),
  state: text("state").$type<OutboundDraft["state"]>().notNull().default("pending"),
  history: jsonb("history").$type<DraftEvent[]>().notNull(),
  rewrite: text("rewrite").unique(),
  placeId: text("place_id"),
  deliveries: jsonb("deliveries")
    .$type<(typeof imDeliveries.$inferInsert)[]>()
    .notNull()
    .default([]),
  document: jsonb("document").$type<{ args: DocArgs; seq: number }>(),
  createdAt: createdAt(),
});
