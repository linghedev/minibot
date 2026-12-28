/**
 * 外部收件和发件独立于内部对话。按安装隔离地址和游标，重试固定原目标与原内容。
 */
import { sql } from "drizzle-orm";
import type { ImCredentials, ImPlatform, ImReceipt, ImSource } from "@minibot/protocol/api";
import {
  boolean,
  check,
  index,
  integer,
  jsonb,
  pgTable,
  primaryKey,
  text,
  unique,
  uniqueIndex,
} from "drizzle-orm/pg-core";
import { users } from "./account.ts";
import { bots } from "./bots.ts";
import { createdAt, id, time } from "./columns.ts";
import { messages, runs } from "./chats.ts";

/** 断开时清除凭证，保留历史记录。每次安装都有独立版本。 */
export const imApps = pgTable(
  "im_apps",
  {
    id: id(),
    botId: text("bot_id")
      .notNull()
      .references(() => bots.id, { onDelete: "cascade" }),
    platform: text("platform").$type<ImPlatform>().notNull(),
    identity: text("identity").notNull(),
    name: text("name").notNull(),
    url: text("url"),
    credentials: jsonb("credentials").$type<ImCredentials>(),
    version: text("version").notNull(),
    cursor: text("cursor"),
    createdAt: createdAt(),
  },
  (t) => [
    uniqueIndex("im_active_identity")
      .on(t.platform, t.identity)
      .where(sql`${t.credentials} is not null`),
    uniqueIndex("im_active_bot")
      .on(t.botId, t.platform)
      .where(sql`${t.credentials} is not null`),
  ],
);
/** 飞书 open_id 限当前应用，Telegram 用户编号跨应用有效。 */
export const imAccounts = pgTable(
  "im_accounts",
  {
    id: id(),
    scope: text("scope").notNull(),
    sender: text("sender").notNull(),
    memberId: text("member_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    createdAt: createdAt(),
  },
  (t) => [unique().on(t.scope, t.sender), unique().on(t.scope, t.memberId)],
);
/** 绑定码只存摘要，新码使同一成员的旧码失效。 */
export const imCodes = pgTable(
  "im_codes",
  {
    hash: text("hash").primaryKey(),
    appId: text("app_id")
      .notNull()
      .references(() => imApps.id, { onDelete: "cascade" }),
    memberId: text("member_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    expiresAt: time("expires_at").notNull(),
  },
  (t) => [unique().on(t.appId, t.memberId)],
);
/** 话题空串专指无话题，群授权不可继承到不同群。 */
export const imPlaces = pgTable(
  "im_places",
  {
    id: id(),
    appId: text("app_id")
      .notNull()
      .references(() => imApps.id, { onDelete: "cascade" }),
    peer: text("peer").notNull(),
    group: boolean("is_group").notNull(),
    thread: text("thread").notNull(),
    name: text("name").notNull(),
    topic: text("topic"),
    approved: boolean("approved").notNull().default(false),
    // 撤权后即使重新批准原群，旧草稿也不能继承新的授权。
    approvalRevision: integer("approval_revision").notNull().default(0),
    accountId: text("account_id").references(() => imAccounts.id, { onDelete: "set null" }),
  },
  (t) => [unique().on(t.appId, t.group, t.peer, t.thread)],
);
/** 平台事件通过准入检查后才存正文，内部消息提交时清空临时内容。 */
export const imInbound = pgTable(
  "im_inbound",
  {
    id: id(),
    placeId: text("place_id")
      .notNull()
      .references(() => imPlaces.id, { onDelete: "cascade" }),
    version: text("version").notNull(),
    externalId: text("external_id").notNull(),
    accountId: text("account_id").references(() => imAccounts.id, { onDelete: "set null" }),
    messageId: text("message_id").references(() => messages.id, { onDelete: "cascade" }),
    payload: jsonb("payload").$type<{
      text: string;
      quote?: string;
      media?: { key: string; name: string; image: boolean }[];
    }>(),
    createdAt: createdAt(),
    state: text("state").notNull().default("pending"),
  },
  (t) => [
    unique().on(t.placeId, t.externalId),
    index().on(t.state, t.createdAt),
    unique().on(t.messageId),
  ],
);
/** 插话和首条消息一样参与接收范围判断，网页的 placeId 为空。 */
export const imInputs = pgTable(
  "im_inputs",
  {
    // 首条消息与升级前的记录不需要插话回执。
    delivery: text("delivery", { enum: ["pending", "accepted", "applied"] }),
    runId: text("run_id")
      .notNull()
      .references(() => runs.id, { onDelete: "cascade" }),
    messageId: text("message_id")
      .notNull()
      .references(() => messages.id, { onDelete: "cascade" }),
    placeId: text("place_id").references(() => imPlaces.id, { onDelete: "cascade" }),
  },
  (t) => [
    primaryKey({ columns: [t.runId, t.messageId] }),
    check("im_inputs_delivery_check", sql`${t.delivery} in ('pending', 'accepted', 'applied')`),
  ],
);
/** 原收件固定了接入版本、会话、绑定和引用。卡片保留起草时的显示名称，成员只能修改正文。 */
export const imDrafts = pgTable(
  "im_drafts",
  {
    id: id(),
    runId: text("run_id")
      .notNull()
      .references(() => runs.id, { onDelete: "cascade" }),
    messageId: text("message_id")
      .notNull()
      .references(() => messages.id, { onDelete: "cascade" }),
    callId: text("call_id").notNull(),
    eventId: text("event_id")
      .notNull()
      .references(() => imInbound.id, { onDelete: "cascade" }),
    approvalRevision: integer("approval_revision").notNull(),
    account: text("account").notNull(),
    name: text("name").notNull(),
    text: text("text").notNull(),
    revision: integer("revision").notNull().default(1),
    state: text("state", { enum: ["pending", "cancelled", "confirmed"] })
      .notNull()
      .default("pending"),
    decidedBy: text("decided_by").references(() => users.id, { onDelete: "set null" }),
    decidedAt: time("decided_at"),
    createdAt: createdAt(),
  },
  (t) => [
    unique().on(t.runId, t.callId),
    index().on(t.state, t.createdAt),
    check("im_drafts_state", sql`${t.state} in ('pending', 'cancelled', 'confirmed')`),
  ],
);
/** 发送状态只记录可向成员展示的错误。超时没有幂等保障时需要人工核对。 */
export const imDeliveries = pgTable(
  "im_deliveries",
  {
    id: id(),
    key: text("logical_key").notNull().unique(),
    appId: text("app_id")
      .notNull()
      .references(() => imApps.id, { onDelete: "cascade" }),
    version: text("version").notNull(),
    placeId: text("place_id")
      .notNull()
      .references(() => imPlaces.id, { onDelete: "cascade" }),
    source: jsonb("source").$type<ImSource>().notNull(),
    draftId: text("draft_id")
      .unique()
      .references(() => imDrafts.id, { onDelete: "cascade" }),
    runId: text("run_id").references(() => runs.id, { onDelete: "cascade" }),
    messageId: text("message_id").references(() => messages.id, { onDelete: "cascade" }),
    accountId: text("account_id").references(() => imAccounts.id, { onDelete: "set null" }),
    recipient: text("recipient"),
    replyTo: text("reply_to"),
    text: text("text").notNull(),
    fileId: text("file_id"),
    fileName: text("file_name"),
    kind: text("kind").$type<ImReceipt["kind"]>().notNull(),
    state: text("state").$type<ImReceipt["state"]>().notNull().default("queued"),
    externalId: text("external_id"),
    reason: text("reason"),
    attempts: integer("attempts").notNull().default(0),
    nextAt: time("next_at").notNull().defaultNow(),
    createdAt: createdAt(),
  },
  (t) => [index().on(t.state, t.nextAt), index().on(t.placeId, t.createdAt)],
);
