/** 缺陷属于团队，删除成员或消息只解除对应关联。 */
import { bugSeverities, bugStatuses } from "@minibot/protocol/api";
import { sql } from "drizzle-orm";
import { check, integer, pgTable, text } from "drizzle-orm/pg-core";
import { users } from "./account.ts";
import { messages } from "./chats.ts";
import { id, time } from "./columns.ts";

/** 版本号用于避免同时编辑时覆盖其他成员的修改。 */
export const bugs = pgTable(
  "bugs",
  {
    id: id(),
    title: text("title").notNull(),
    steps: text("steps").notNull(),
    severity: text("severity", { enum: bugSeverities }).notNull(),
    status: text("status", { enum: bugStatuses }).notNull().default("待处理"),
    ownerId: text("owner_id").references(() => users.id, { onDelete: "set null" }),
    messageId: text("message_id").references(() => messages.id, { onDelete: "set null" }),
    revision: integer("revision").notNull().default(1),
    updatedAt: time("updated_at").notNull().defaultNow(),
  },
  (t) => [
    check("bug_status_check", sql`${t.status} in ('待处理','修复中','已修复','已关闭')`),
    check("bug_severity_check", sql`${t.severity} in ('严重','高','中','低')`),
  ],
);
