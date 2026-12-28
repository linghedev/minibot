/**
 * 例行任务的表。随所属的 Bot 删除，也随它发消息的对话删除。
 */
import type { HookFilter, HookRequest, HookEvent } from "@minibot/protocol/api";
import { sql } from "drizzle-orm";
import { jsonb, boolean, check, index, integer, pgTable, text } from "drizzle-orm/pg-core";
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
    revision: integer("revision").notNull().default(1),
    cron: text("cron"),
    cronText: text("cron_text"),
    onceAt: time("once_at"),
    timezone: text("timezone"),
    hookFilter: jsonb("hook_filter").$type<HookFilter>(),
    webhookToken: text("webhook_token").unique(),
    channelId: text("channel_id")
      .notNull()
      .references(() => channels.id, { onDelete: "cascade" }),
    enabled: boolean("enabled").notNull().default(true),
    nextAt: time("next_at"),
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
    index("routines_bot_idx").on(t.botId),
  ],
);

/** 每次入站请求独立保存，命中时主键也是对话里的触发标记。 */
export const hookEvents = pgTable(
  "hook_events",
  {
    id: id(),
    routineId: text("routine_id")
      .notNull()
      .references(() => routines.id, { onDelete: "cascade" }),
    request: jsonb("request").$type<HookRequest>().notNull(),
    status: text("status").$type<HookEvent["status"]>().notNull(),
    replayOf: text("replay_of"),
    reply: text("reply"),
    createdAt: createdAt(),
  },
  (t) => [index("hook_events_recent").on(t.routineId, t.createdAt)],
);
