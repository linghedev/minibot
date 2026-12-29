/**
 * 自动接话判断独立于 Bot 的任务，模型没有选中任何 Bot 时也保留用量。只保存去重编号和计量信息，
 * 不复制群聊内容。每月提醒由团队按 Bot 选用，删除 Bot 时一起删除。
 */
import { sql } from "drizzle-orm";
import { bigint, check, index, integer, pgTable, text } from "drizzle-orm/pg-core";
import { bots } from "./bots.ts";
import { createdAt, time } from "./columns.ts";

/** 保留已删除任务和不生成任务的共创建议的计量字段。没有外键，不复制对话、任务指令、操作记录或已删除的名称。 */
export const archivedRunUsage = pgTable(
  "archived_run_usage",
  {
    runId: text("run_id").primaryKey(),
    botId: text("bot_id").notNull(),
    modelRef: text("model_ref"),
    routineId: text("routine_id"),
    startedAt: time("started_at").notNull(),
    input: integer("input_tokens").notNull(),
    output: integer("output_tokens").notNull(),
    cacheRead: integer("cache_read_tokens").notNull(),
    cacheWrite: integer("cache_write_tokens").notNull(),
  },
  (table) => [index("archived_run_usage_time_idx").on(table.startedAt)],
);

/** 每条触发消息至多记一次。判断完成时原消息可能已被删除，编号仅用于去重。 */
export const selectionUsage = pgTable(
  "selection_usage",
  {
    messageId: text("message_id").primaryKey(),
    modelRef: text("model_ref").notNull(),
    input: integer("input_tokens").notNull(),
    output: integer("output_tokens").notNull(),
    cacheRead: integer("cache_read_tokens").notNull(),
    cacheWrite: integer("cache_write_tokens").notNull(),
    createdAt: createdAt(),
  },
  (t) => [
    index("selection_usage_time_idx").on(t.createdAt),
    check(
      "selection_usage_tokens_check",
      sql`${t.input} >= 0 and ${t.output} >= 0 and ${t.cacheRead} >= 0 and ${t.cacheWrite} >= 0`,
    ),
  ],
);

/** 未设置时没有记录。阈值只用于展示提醒，执行任务时不读取。 */
export const botUsageReminders = pgTable(
  "bot_usage_reminders",
  {
    botId: text("bot_id")
      .primaryKey()
      .references(() => bots.id, { onDelete: "cascade" }),
    monthlyTokens: bigint("monthly_tokens", { mode: "number" }).notNull(),
  },
  (t) => [check("bot_usage_reminders_positive", sql`${t.monthlyTokens} > 0`)],
);
