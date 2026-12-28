/** 团队审批独立保存，删除成员或原消息时保留意见和决定。 */
import { sql } from "drizzle-orm";
import { pgTable, text, check, index } from "drizzle-orm/pg-core";
import { users } from "./account.ts";
import { messages } from "./chats.ts";
import { createdAt, id, time } from "./columns.ts";

/** 仅指定的审批人能从待审批改为同意或拒绝。 */
export const approvals = pgTable(
  "team_approvals",
  {
    id: id(),
    requesterId: text("requester_id").references(() => users.id, { onDelete: "set null" }),
    approverId: text("approver_id").references(() => users.id, { onDelete: "set null" }),
    messageId: text("message_id").references(() => messages.id, { onDelete: "set null" }),
    title: text("title").notNull(),
    description: text("description").notNull(),
    status: text("status", { enum: ["pending", "approved", "rejected"] })
      .notNull()
      .default("pending"),
    opinion: text("opinion").notNull().default(""),
    createdAt: createdAt(),
    decidedAt: time("decided_at"),
  },
  (t) => [
    index("team_approvals_requester_idx").on(t.requesterId),
    index("team_approvals_approver_idx").on(t.approverId),
    check("team_approvals_status_check", sql`${t.status} in ('pending','approved','rejected')`),
  ],
);
