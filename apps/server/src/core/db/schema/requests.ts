/** 团队共享需求。原消息删除时仅解除关联，已收集的反馈和决定继续保留。 */
import type { UpdateRequest } from "@minibot/protocol/api";
import { sql } from "drizzle-orm";
import { check, integer, pgTable, text } from "drizzle-orm/pg-core";
import { messages } from "./chats.ts";
import { id, createdAt } from "./columns.ts";

/** 版本每次保存递增，文字字段用空串表示尚未填写。 */
export const requests = pgTable(
  "request_pool",
  {
    id: id(),
    createdAt: createdAt(),
    version: integer("version").notNull().default(1),
    title: text("title").notNull(),
    description: text("description").notNull(),
    source: text("source").notNull(),
    proposer: text("proposer").notNull(),
    messageId: text("message_id").references(() => messages.id, { onDelete: "set null" }),
    priority: text("priority").$type<UpdateRequest["priority"]>().notNull(),
    status: text("status").$type<UpdateRequest["status"]>().notNull().default("待评估"),
    reason: text("reason").notNull().default(""),
    followUp: text("follow_up").notNull().default(""),
  },
  (t) => [
    check("request_status_check", sql`${t.status} in ('待评估','已采纳','进行中','已完成','不做')`),
    check("request_priority_check", sql`${t.priority} in ('高','中','低')`),
  ],
);
