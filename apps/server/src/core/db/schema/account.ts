/**
 * 账号的表：成员、登录会话、邀请链接、重置密码的链接。
 */
import type { RoleRecord } from "@minibot/protocol/api";
import { jsonb, index, pgTable, text } from "drizzle-orm/pg-core";
import type { Member } from "@minibot/protocol/api";
import { createdAt, id, time } from "./columns.ts";

/** 成员。`email` 存的是去掉首尾空白并转成小写后的值，所以唯一约束不区分大小写。 */
export const users = pgTable("users", {
  id: id(),
  role: jsonb("team_role").$type<RoleRecord>(),
  email: text("email").notNull().unique(),
  name: text("name").notNull(),
  availability: jsonb("availability").$type<NonNullable<Member["availability"]>>(),
  passwordHash: text("password_hash").notNull(),
  createdAt: createdAt(),
});

/** 登录会话。cookie 里的随机串只存 SHA-256，拿到数据库也还原不出 cookie；登出就是删掉这一行。 */
export const sessions = pgTable(
  "sessions",
  {
    tokenHash: text("token_hash").primaryKey(),
    userId: text("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    createdAt: createdAt(),
    expiresAt: time("expires_at").notNull(),
  },
  (t) => [index("sessions_user_idx").on(t.userId)],
);

/** 邀请链接。链接里的随机串只存 SHA-256；`used_at` 有值表示已经用过，一条邀请只能注册一个账号。 */
export const invites = pgTable("invites", {
  tokenHash: text("token_hash").primaryKey(),
  createdBy: text("created_by").references(() => users.id, { onDelete: "set null" }),
  createdAt: createdAt(),
  expiresAt: time("expires_at").notNull(),
  usedAt: time("used_at"),
  usedBy: text("used_by").references(() => users.id, { onDelete: "set null" }),
});

/**
 * 重置密码的链接（找回密码）。随机串只存 SHA-256；`user_id` 是给谁重置，成员被删时一起删。
 * `created_by` 是生成它的成员，为空表示是在 server 上用命令 `minibot reset-password` 生成的。
 * `used_at` 有值表示已经用过；`revoked_at` 有值表示作废了（又给同一个人生成了一条、他自己改了密码、或生成它的成员被移除）。
 */
export const passwordResets = pgTable(
  "password_resets",
  {
    tokenHash: text("token_hash").primaryKey(),
    userId: text("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    createdBy: text("created_by").references(() => users.id, { onDelete: "set null" }),
    createdAt: createdAt(),
    expiresAt: time("expires_at").notNull(),
    usedAt: time("used_at"),
    revokedAt: time("revoked_at"),
  },
  (t) => [index("password_resets_user_idx").on(t.userId)],
);

/** 只保存未完成的待办，接收人离开时一起清理。 */
export const roleHandoffs = pgTable("team_handoffs", {
  id: id(),
  memberId: text("member_id")
    .notNull()
    .references(() => users.id, { onDelete: "cascade" }),
  sender: text("sender").notNull(),
  task: text("task").notNull(),
  createdAt: createdAt(),
});
