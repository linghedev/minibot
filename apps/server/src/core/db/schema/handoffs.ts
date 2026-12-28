/**
 * 同步分派和群里异步协作共用回执。删除 Bot 会清理任务，仍保留任务编号和当时的署名，
 * 以便区分已经交接过的同事和刚加入的同名 Bot。删除整段对话时一起清理。
 */
import { sql } from "drizzle-orm";
import { boolean, check, index, pgTable, primaryKey, text, uniqueIndex } from "drizzle-orm/pg-core";
import { channels } from "./chats.ts";

/**
 * 群聊的 triggerId 指向最初的成员消息，单聊留空。requestId 只在公开发给同事时写。
 * 同一发起任务要求回报的各行共享一次跟进的任务编号，无法跟进时记下原因。
 */
export const handoffs = pgTable(
  "handoffs",
  {
    channelId: text("channel_id")
      .notNull()
      .references(() => channels.id, { onDelete: "cascade" }),
    parentId: text("parent_id").notNull(),
    toolCallId: text("tool_call_id").notNull(),
    triggerId: text("trigger_id"),
    senderId: text("sender_id").notNull(),
    senderName: text("sender_name").notNull(),
    botId: text("bot_id").notNull(),
    botName: text("bot_name").notNull(),
    task: text("task").notNull(),
    requestId: text("request_id"),
    runId: text("run_id").notNull().unique(),
    messageId: text("message_id").notNull(),
    reportBack: boolean("report_back").notNull(),
    reportRunId: text("report_run_id"),
    reportError: text("report_error"),
  },
  (t) => [
    primaryKey({ columns: [t.parentId, t.toolCallId] }),
    uniqueIndex("handoffs_parent_bot_idx").on(t.parentId, t.botId),
    uniqueIndex("handoffs_trigger_bot_idx").on(t.triggerId, t.botId),
    index("handoffs_pending_idx")
      .on(t.channelId, t.parentId)
      .where(sql`${t.reportBack} and ${t.reportRunId} is null and ${t.reportError} is null`),
    check("handoffs_public_check", sql`not ${t.reportBack} or ${t.requestId} is not null`),
    check("handoffs_report_check", sql`${t.reportRunId} is null or ${t.reportError} is null`),
  ],
);
