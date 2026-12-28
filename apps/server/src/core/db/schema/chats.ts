/**
 * 对话的表：对话、群聊成员名单、任务、消息、每个成员读到哪里（D3）。对话删除时里面的消息和任务一起删。
 * `messages.author_id` 不设外键：成员或 Bot 被删后，它在群聊里说过的话留着，网页按查不到作者显示。
 */
import { projects } from "./projects.ts";
import type { ContextSample } from "@minibot/protocol";
import type {
  ImSource,
  SendMessageBody,
  MessageReference,
  Part,
  TaskDeviceTarget,
} from "@minibot/protocol/api";
import type { ReactionBody } from "@minibot/protocol/api";
import { sql } from "drizzle-orm";
import {
  type AnyPgColumn,
  boolean,
  check,
  index,
  integer,
  jsonb,
  pgTable,
  primaryKey,
  text,
  uniqueIndex,
} from "drizzle-orm/pg-core";
import { users } from "./account.ts";
import { bots } from "./bots.ts";
import { createdAt, id, time } from "./columns.ts";
import { machines } from "./machines.ts";

/**
 * 对话。两种，用哪一列有值区分：`bot_id` 有值是这个 Bot 自己的对话（每个 Bot 恰好一个，随 Bot 删除）；
 * `name` 有值是成员建的群聊。两列必须恰好有一列有值。默认负责人只用于群聊，Bot 被删时清除负责人。
 */
export const channels = pgTable(
  "channels",
  {
    projectId: text("project_id").references(() => projects.id, { onDelete: "set null" }),
    id: id(),
    botId: text("bot_id")
      .unique()
      .references(() => bots.id, { onDelete: "cascade" }),
    name: text("name"),
    parentId: text("parent_id").references((): AnyPgColumn => channels.id, { onDelete: "cascade" }),
    branchRoot: jsonb("branch_root").$type<MessageReference>(),
    resolved: boolean("resolved").notNull().default(false),
    restrictBots: boolean("restrict_bots").notNull().default(false),
    leadBotId: text("lead_bot_id").references(() => bots.id, { onDelete: "set null" }),
    createdBy: text("created_by").references(() => users.id, { onDelete: "set null" }),
    createdAt: createdAt(),
  },
  (t) => [
    index("channels_parent_idx").on(t.parentId),
    check("channels_kind_check", sql`(${t.botId} is null) <> (${t.name} is null)`),
    check("channels_group_lead_check", sql`${t.botId} is null or ${t.leadBotId} is null`),
    index("channels_lead_bot_idx")
      .on(t.leadBotId)
      .where(sql`${t.leadBotId} is not null`),
  ],
);

/**
 * 群聊的成员名单，保留编辑时的排列。是否限制成员由对话记录，删除最后一个 Bot 也不会开放给全团队。
 */
export const chatMembers = pgTable(
  "chat_members",
  {
    channelId: text("channel_id")
      .notNull()
      .references(() => channels.id, { onDelete: "cascade" }),
    botId: text("bot_id")
      .notNull()
      .references(() => bots.id, { onDelete: "cascade" }),
    position: integer("position").notNull(),
  },
  (t) => [
    primaryKey({ columns: [t.channelId, t.botId] }),
    index("chat_members_bot_idx").on(t.botId),
  ],
);

/** 由派发入口记录的可信来源；不同主体的插话会使这次任务失去设备访问权。 */
export type RunOrigin =
  | { kind: "member"; memberId: string; deviceTargets?: TaskDeviceTarget[] }
  | { kind: "routine"; routineId: string; via: "schedule" | "webhook" | "manual"; revision: number }
  | { kind: "delegated"; parentId: string }
  | { kind: "mixed" };

/**
 * 任务：Bot 的一次执行。`id` 就是下发给 runner 的任务 id；`session_id` 决定 runner 接着哪段上下文
 * （成员触发的是对话 id，例行任务每次触发是一个新 id）；`fire_id` 是例行任务的触发标记，成员触发的为空。
 * `machine_id` 是任务在哪台机器上执行的：Bot 会换机器（D1），机器列表里「最近一次任务」按它算；机器被移除时置空。
 * `memory_revision` 与派发时的记忆全文同时读取。旧任务没有版本，不能用迟到的全文覆盖主本。
 * 四个 `*_tokens` 是这次任务里所有模型请求的用量之和。
 */
export const runs = pgTable(
  "runs",
  {
    id: id(),
    channelId: text("channel_id")
      .notNull()
      .references(() => channels.id, { onDelete: "cascade" }),
    sessionId: text("session_id").notNull(),
    workspaceId: text("workspace_id"),
    memoryRevision: integer("memory_revision"),
    modelRef: text("model_ref"),
    origin: jsonb("origin").$type<RunOrigin>(),
    botId: text("bot_id")
      .notNull()
      .references(() => bots.id, { onDelete: "cascade" }),
    machineId: text("machine_id").references(() => machines.id, { onDelete: "set null" }),
    status: text("status", { enum: ["running", "succeeded", "partial", "failed", "cancelled"] })
      .notNull()
      .default("running"),
    error: text("error"),
    fireId: text("fire_id"),
    samples: jsonb("context_samples").$type<ContextSample[]>(),
    inputTokens: integer("input_tokens").notNull().default(0),
    outputTokens: integer("output_tokens").notNull().default(0),
    cacheReadTokens: integer("cache_read_tokens").notNull().default(0),
    cacheWriteTokens: integer("cache_write_tokens").notNull().default(0),
    startedAt: time("started_at").notNull().defaultNow(),
    endedAt: time("ended_at"),
  },
  (t) => [
    check(
      "runs_status_check",
      sql`${t.status} in ('running', 'succeeded', 'partial', 'failed', 'cancelled')`,
    ),
    index("runs_bot_time_idx").on(t.botId, t.startedAt),
    index("runs_channel_idx").on(t.channelId),
    index("runs_machine_time_idx").on(t.machineId, t.startedAt),
    // 执行中的任务很少：查「这个 Bot 在这个对话里是不是正在执行」和启动时收拾上次没结束的任务都走它。
    index("runs_running_idx")
      .on(t.botId, t.channelId)
      .where(sql`${t.status} = 'running'`),
  ],
);

/**
 * 消息。作者三种：`member`（`author_id` 是成员 id）、`bot`（是 Bot id）、`routine`（例行任务触发时发的指令，
 * `author_id` 是这条例行任务所属的 Bot，另有 `routine_*` 三列）。`routine_name` 是触发时的名称：
 * 一次性的例行任务触发后就删了，消息里要留着名字。`fire_id` 是例行任务的触发标记，同一次触发的指令和各个 Bot 的回复相同。
 * `run_id` 只有 Bot 的回复才有；`parts` 是内容分段，格式就是接口里的 `Part[]`。
 */
export const messages = pgTable(
  "messages",
  {
    id: id(),
    channelId: text("channel_id")
      .notNull()
      .references(() => channels.id, { onDelete: "cascade" }),
    authorKind: text("author_kind", { enum: ["member", "bot", "routine"] }).notNull(),
    authorId: text("author_id").notNull(),
    clientMessageId: text("client_message_id"),
    editVersion: integer("edit_version").notNull().default(0),
    recalled: boolean("recalled").notNull().default(false),
    // 仅供原发送者重试与幂等核对。null 表示按需请求，空数组表示明确禁用设备。
    deviceTargets: jsonb("device_targets").$type<TaskDeviceTarget[]>(),
    routineId: text("routine_id"),
    routineName: text("routine_name"),
    routineVia: text("routine_via", { enum: ["schedule", "webhook", "manual"] }),
    fireId: text("fire_id"),
    // 只在写入时保存一层引用，原消息与引用随同一条对话一起删除。
    source: jsonb("im_source").$type<ImSource>(),
    revision: text("revision", { enum: ["edited", "recalled"] }),
    reference: jsonb("reference").$type<MessageReference>(),
    parts: jsonb("parts").$type<Part[]>().notNull().default([]),
    runId: text("run_id")
      .unique()
      .references(() => runs.id, { onDelete: "set null" }),
    pinnedAt: time("pinned_at"),
    createdAt: createdAt(),
  },
  (t) => [
    check("messages_author_kind_check", sql`${t.authorKind} in ('member', 'bot', 'routine')`),
    check(
      "messages_routine_check",
      sql`(${t.authorKind} = 'routine') = (${t.routineId} is not null and ${t.routineName} is not null and ${t.routineVia} in ('schedule', 'webhook', 'manual'))`,
    ),
    // 按对话分页取消息：同一毫秒里的多条消息用 id 定先后。
    uniqueIndex("messages_sender_request_idx")
      .on(t.authorId, t.clientMessageId)
      .where(sql`${t.clientMessageId} is not null`),
    index("messages_pinned_idx")
      .on(t.channelId, t.pinnedAt, t.id)
      .where(sql`${t.pinnedAt} is not null`),
    index("messages_channel_time_idx").on(t.channelId, t.createdAt, t.id),
    index("messages_fire_idx")
      .on(t.fireId)
      .where(sql`${t.fireId} is not null`),
  ],
);

/**
 * 每个成员每条对话读到哪里（D3）。`message_id` 是读到的那条消息，`read_at` 是那条消息的 `created_at`（抄一份，比较未读时不用再连表）；
 * 只往后推。成员或对话被删时一起删；那条消息被删时 `message_id` 置空，`read_at` 照旧有效。
 */
export const chatReads = pgTable(
  "chat_reads",
  {
    userId: text("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    channelId: text("channel_id")
      .notNull()
      .references(() => channels.id, { onDelete: "cascade" }),
    messageId: text("message_id").references(() => messages.id, { onDelete: "set null" }),
    readAt: time("read_at").notNull(),
  },
  (t) => [primaryKey({ columns: [t.userId, t.channelId] })],
);

/** 小团队的选票与问题同存，按投票锁行更新。署名保留投票时的名字，成员离开不影响计票。 */
export const polls = pgTable(
  "team_polls",
  {
    id: id(),
    channelId: text("channel_id")
      .notNull()
      .references(() => channels.id, { onDelete: "cascade" }),
    creatorId: text("creator_id").notNull(),
    creator: text("creator").notNull(),
    question: text("question").notNull(),
    options: text("options").array().notNull(),
    multiple: boolean("multiple").notNull(),
    anonymous: boolean("anonymous").notNull(),
    deadline: time("deadline"),
    closed: boolean("closed").notNull().default(false),
    published: boolean("published").notNull().default(false),
    ballots: jsonb("ballots")
      .$type<{ memberId: string; name: string | null; choices: number[] }[]>()
      .notNull()
      .default([]),
    createdAt: createdAt(),
  },
  (t) => [index("team_polls_channel_idx").on(t.channelId, t.createdAt)],
);

/** 团队保存的流水线定义。步骤中的 Bot 被删除后，重新启动时由群聊校验成员。 */
export const workflows = pgTable("workflows", {
  id: id(),
  definition: jsonb("definition").$type<import("@minibot/protocol/api").Workflow>().notNull(),
  createdAt: createdAt(),
});

/** 群聊编号同时是实例编号。保存启动时的定义快照，执行状态由关联的任务提供。 */
export const workflowRuns = pgTable("workflow_runs", {
  chatId: text("chat_id")
    .primaryKey()
    .references(() => channels.id, { onDelete: "cascade" }),
  memberId: text("member_id").notNull(),
  definition: jsonb("definition").$type<import("@minibot/protocol/api").Workflow>().notNull(),
  goal: text("goal").notNull(),
  createdAt: createdAt(),
  attempts: jsonb("attempts")
    .$type<{ stepId: string; runId?: string; error?: string; messageId?: string }[]>()
    .notNull()
    .default([]),
});

/** 发送时确定收件人。同一条消息提到多人时，每人独立处理。 */
export const inboxMentions = pgTable(
  "inbox_mentions",
  {
    memberId: text("member_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    messageId: text("message_id")
      .notNull()
      .references(() => messages.id, { onDelete: "cascade" }),
    status: text("status", { enum: ["pending", "later", "done"] })
      .notNull()
      .default("pending"),
  },
  (t) => [
    primaryKey({ columns: [t.memberId, t.messageId] }),
    index("inbox_message_idx").on(t.messageId),
    check("inbox_status", sql`${t.status} in ('pending','later','done')`),
  ],
);

/** 只记录成员实际看到的消息，不跟随对话的未读标记移动。 */
export const messageReceipts = pgTable(
  "message_receipts",
  {
    messageId: text("message_id")
      .notNull()
      .references(() => messages.id, { onDelete: "cascade" }),
    userId: text("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
  },
  (t) => [
    primaryKey({ columns: [t.messageId, t.userId] }),
    index("message_receipts_user_idx").on(t.userId),
  ],
);

/** 未发送的个人草稿。保留目标名称，删除对话后仍能向发送人说明失败原因。 */
export const scheduledMessages = pgTable(
  "scheduled_messages",
  {
    id: id(),
    memberId: text("member_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    chatId: text("chat_id").notNull(),
    target: text("target").notNull(),
    body: jsonb("body").$type<SendMessageBody>().notNull(),
    sendAt: time("send_at").notNull(),
    failure: text("failure"),
  },
  (t) => [
    index("scheduled_due_idx")
      .on(t.sendAt)
      .where(sql`${t.failure} is null`),
    index("scheduled_member_idx").on(t.memberId),
  ],
);

/** 回应按消息、成员和种类去重，删除消息或成员时一起删除。 */
export const messageReactions = pgTable(
  "message_reactions",
  {
    messageId: text("message_id")
      .notNull()
      .references(() => messages.id, { onDelete: "cascade" }),
    memberId: text("member_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    kind: text("kind").$type<ReactionBody["kind"]>().notNull(),
  },
  (t) => [primaryKey({ columns: [t.messageId, t.memberId, t.kind] })],
);

/** 同一成员对一条消息只保留一个提醒，到期后留到本人确认或原消息删除。 */
export const messageReminders = pgTable(
  "message_reminders",
  {
    userId: text("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    messageId: text("message_id")
      .notNull()
      .references(() => messages.id, { onDelete: "cascade" }),
    dueAt: time("due_at").notNull(),
  },
  (t) => [
    primaryKey({ columns: [t.userId, t.messageId] }),
    index("message_reminders_message_idx").on(t.messageId),
  ],
);
