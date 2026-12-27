/**
 * 专用设备身份与审批记录。工作环境与设备不共用任何密钥或外键，历史任务被删除时仍保留防重凭据。
 * 具体请求、文件和输出只随活跃调用短暂存在，库中长期保留授权范围、参数摘要和结果分类。
 */
import type { DeviceCapability, DevicePolicy } from "@minibot/protocol";
import type { DeviceGrantBody, DeviceStatus } from "@minibot/protocol/api";
import {
  boolean,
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
import { channels } from "./chats.ts";
import { createdAt, id, time } from "./columns.ts";
import { routines } from "./routines.ts";

/** 配对码只存哈希，消费时在事务内按哈希、所属成员和时限删除。 */
export const devicePairs = pgTable(
  "device_pairs",
  {
    codeHash: text("code_hash").primaryKey(),
    ownerId: text("owner_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    expiresAt: time("expires_at").notNull(),
    createdAt: createdAt(),
  },
  (t) => [index("device_pairs_owner_idx").on(t.ownerId)],
);

/** 一次配对分配一个设备身份。策略上限来自本机，每次收紧或恢复都递增 version。 */
export const devices = pgTable(
  "devices",
  {
    id: id(),
    ownerId: text("owner_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    name: text("name").notNull(),
    os: text("os").notNull(),
    credentialHash: text("credential_hash").notNull(),
    policy: jsonb("policy").$type<DevicePolicy>().notNull(),
    enabled: jsonb("enabled").$type<DeviceCapability[]>().notNull(),
    shared: boolean("shared").notNull().default(false),
    paused: boolean("paused").notNull().default(false),
    version: integer("version").notNull().default(1),
    revokedAt: time("revoked_at"),
    createdAt: createdAt(),
  },
  (t) => [index("devices_owner_idx").on(t.ownerId)],
);

/** 将持续授权绑定到具体的设备版本、工作环境、成员或例行任务定义以及接收范围。 */
export const deviceGrants = pgTable(
  "device_grants",
  {
    id: id(),
    deviceId: text("device_id")
      .notNull()
      .references(() => devices.id, { onDelete: "cascade" }),
    memberId: text("member_id").references(() => users.id, { onDelete: "cascade" }),
    botId: text("bot_id")
      .notNull()
      .references(() => bots.id, { onDelete: "cascade" }),
    chatId: text("chat_id")
      .notNull()
      .references(() => channels.id, { onDelete: "cascade" }),
    routineId: text("routine_id").references(() => routines.id, { onDelete: "cascade" }),
    machineId: text("machine_id").notNull(),
    body: jsonb("body").$type<DeviceGrantBody>().notNull(),
    expiresAt: time("expires_at").notNull(),
    revokedAt: time("revoked_at"),
    createdAt: createdAt(),
  },
  (t) => [
    index("device_grants_device_idx").on(t.deviceId),
    index("device_grants_routine_idx").on(t.routineId),
  ],
);

/** 操作 ID 在第一次联系设备前确定。审批或认领只通过带旧状态、版本和期限的条件更新。 */
export const deviceOperations = pgTable(
  "device_operations",
  {
    id: id(),
    jobId: text("job_id").notNull(),
    toolCallId: text("tool_call_id").notNull(),
    deviceId: text("device_id").notNull(),
    ownerId: text("owner_id").notNull(),
    botId: text("bot_id").notNull(),
    memberId: text("member_id"),
    routineId: text("routine_id"),
    via: text("via", { enum: ["schedule", "manual", "webhook"] }),
    action: text("action").$type<DeviceCapability>().notNull(),
    scope: text("scope").notNull(),
    requestHash: text("request_hash").notNull(),
    policyVersion: text("policy_version").notNull(),
    deviceVersion: integer("device_version").notNull(),
    version: text("version"),
    expiresAt: time("expires_at").notNull(),
    grantId: text("grant_id"),
    decidedBy: text("decided_by"),
    decidedAt: time("decided_at"),
    status: text("status").$type<DeviceStatus>().notNull(),
    reason: text("reason"),
    createdAt: createdAt(),
    endedAt: time("ended_at"),
  },
  (t) => [
    uniqueIndex("device_operations_job_tool_idx").on(t.jobId, t.toolCallId),
    index("device_operations_owner_idx").on(t.ownerId, t.deviceId, t.createdAt),
    index("device_operations_routine_idx").on(t.routineId),
  ],
);

/** 同一工具调用在恢复后可能取得新的传输编号。每个编号只能指向一个操作。 */
export const deviceCalls = pgTable(
  "device_calls",
  {
    jobId: text("job_id").notNull(),
    callId: text("call_id").notNull(),
    operationId: text("operation_id")
      .notNull()
      .references(() => deviceOperations.id, { onDelete: "cascade" }),
  },
  (t) => [primaryKey({ columns: [t.jobId, t.callId] })],
);
