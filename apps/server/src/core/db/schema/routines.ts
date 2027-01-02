/**
 * 例行任务的定义和发生记录。两者随 Bot 或对话删除，删除定义时保留发生记录。
 */
import type { WatchRule } from "@minibot/protocol";
import { sql } from "drizzle-orm";
import {
  bigint,
  boolean,
  check,
  index,
  integer,
  jsonb,
  pgTable,
  text,
  uniqueIndex,
} from "drizzle-orm/pg-core";
import { bots } from "./bots.ts";
import { channels } from "./chats.ts";
import { createdAt, id, time } from "./columns.ts";

/**
 * 例行任务。触发方式至少有一种：`cron`（定时）、`once_at`（一次性的时间）、`webhook_token`（webhook 链接里的随机串）；
 * `cron` 和 `once_at` 不同时有。`timezone` 为空表示用团队默认时区；`cron_text` 是 Bot 创建时给的中文说法（如「工作日 09:00」）。
 * `webhook_token` 存原文：链接要能在网页上反复复制。`last_fire_id` 是上一次触发的触发标记，用它能找到上一次的结果。
 */
export const routines = pgTable(
  "routines",
  {
    id: id(),
    botId: text("bot_id")
      .notNull()
      .references(() => bots.id, { onDelete: "cascade" }),
    name: text("name").notNull(),
    instruction: text("instruction").notNull(),
    /** 群指令按点名顺序固定接收人。没有点名时为空。 */
    mentionBotIds: jsonb("mention_bot_ids").$type<string[]>().notNull().default([]),
    revision: integer("revision").notNull().default(1),
    cron: text("cron"),
    cronText: text("cron_text"),
    onceAt: time("once_at"),
    timezone: text("timezone"),
    watch: jsonb("watch").$type<WatchRule>(),
    webhookToken: text("webhook_token").unique(),
    channelId: text("channel_id")
      .notNull()
      .references(() => channels.id, { onDelete: "cascade" }),
    enabled: boolean("enabled").notNull().default(true),
    nextAt: time("next_at"),
    nextRevision: integer("next_revision"),
    nextTimezone: text("next_timezone"),
    lastAt: time("last_at"),
    lastStatus: text("last_status", {
      enum: ["running", "succeeded", "partial", "failed", "cancelled"],
    }),
    lastFireId: text("last_fire_id"),
    count: integer("count").notNull().default(0),
    createdAt: createdAt(),
  },
  (t) => [
    check(
      "routines_trigger_check",
      sql`(${t.cron} is not null or ${t.onceAt} is not null or ${t.webhookToken} is not null) and not (${t.cron} is not null and ${t.onceAt} is not null)`,
    ),
    check(
      "routines_watch_check",
      sql`${t.watch} is null or (${t.cron} is not null and ${t.webhookToken} is null)`,
    ),
    index("routines_bot_idx").on(t.botId),
  ],
);

/**
 * 一次真实触发或停机期间错过的一段计划。按首次记录的顺序翻页，同一毫秒内的多次触发也能区分先后。
 * 定义可能已被删除，保留当时的编号、版本、时区和指令。补跑沿用原记录，领取时才写入关联消息的触发标记。
 */
export const routineOccurrences = pgTable(
  "routine_occurrences",
  {
    id: id(),
    position: bigint("position", { mode: "number" }).generatedAlwaysAsIdentity(),
    botId: text("bot_id")
      .notNull()
      .references(() => bots.id, { onDelete: "cascade" }),
    channelId: text("channel_id")
      .notNull()
      .references(() => channels.id, { onDelete: "cascade" }),
    routineId: text("routine_id").notNull(),
    revision: integer("revision").notNull(),
    name: text("name").notNull(),
    instruction: text("instruction").notNull(),
    timezone: text("timezone").notNull(),
    via: text("via", { enum: ["schedule", "manual", "webhook", "makeup"] }).notNull(),
    scheduledAt: time("scheduled_at"),
    missedThrough: time("missed_through"),
    startedAt: time("started_at"),
    endedAt: time("ended_at"),
    fireId: text("fire_id").unique(),
    status: text("status", {
      enum: ["missed", "running", "succeeded", "partial", "failed", "cancelled", "interrupted"],
    }).notNull(),
    reason: text("reason"),
    watchFailure: boolean("watch_failure").notNull().default(false),
    resolvedAt: time("resolved_at"),
  },
  (t) => [
    check(
      "routine_occurrences_status_check",
      sql`${t.status} in ('missed','running','succeeded','partial','failed','cancelled','interrupted')`,
    ),
    check(
      "routine_occurrences_via_check",
      sql`${t.via} in ('schedule','manual','webhook','makeup')`,
    ),
    uniqueIndex("routine_occurrences_schedule_idx").on(t.routineId, t.revision, t.scheduledAt),
    index("routine_occurrences_bot_idx").on(t.botId, t.position),
    index("routine_occurrences_routine_idx").on(t.routineId, t.position),
  ],
);
