/**
 * Bot 的表。工作区沿用 Bot ID，机器被移除时保留 Bot 和已有工作环境分配的状态。
 */
import { DEFAULT_BOT_THINKING, type Thinking } from "@minibot/protocol";
import { sql } from "drizzle-orm";
import type { RoleRecord } from "@minibot/protocol/api";
import { jsonb, index, integer, pgTable, text, uniqueIndex } from "drizzle-orm/pg-core";
import { createdAt, id, time } from "./columns.ts";
import { machines } from "./machines.ts";

/**
 * Bot。名称全团队唯一，不区分大小写（`@名称` 要能唯一确定一个 Bot）。`model` 是 `provider/id`，为空时用默认模型；
 * `machine_id` 是已分配的机器。`workspace_assignment` 区分旧版未安排、等待默认主机和曾经分配过环境。
 * `memory` 是 Bot 记忆的主本。保存主本或更换工作环境时递增 `memory_revision`，使此前派发的任务不能再补写记忆。
 * `memory_updated_at` 是 runner 最近一次报回改动的时间。`avatar_shape`、`avatar_color` 是新建时选的头像，
 * 两列同时有值或同时为空；为空的是加这两列之前建的 Bot，网页按 id 算头像。`thinking` 是思考强度（`THINKING_LEVELS` 之一），
 * 新建时取表的默认值，修改时由接口校验。更改默认值不影响已有 Bot。
 */
export const bots = pgTable(
  "bots",
  {
    id: id(),
    role: jsonb("team_role").$type<RoleRecord>(),
    name: text("name").notNull(),
    machineId: text("machine_id").references(() => machines.id, { onDelete: "set null" }),
    workspaceAssignment: text("workspace_assignment")
      .$type<"pending" | "default" | "assigned">()
      .notNull()
      .default("pending"),
    prompt: text("prompt").notNull().default(""),
    model: text("model"),
    thinking: text("thinking").$type<Thinking>().notNull().default(DEFAULT_BOT_THINKING),
    memory: text("memory").notNull().default(""),
    memoryRevision: integer("memory_revision").notNull().default(0),
    memoryUpdatedAt: time("memory_updated_at"),
    avatarShape: text("avatar_shape"),
    avatarColor: integer("avatar_color"),
    createdAt: createdAt(),
  },
  (t) => [
    uniqueIndex("bots_name_unique").on(sql`lower(${t.name})`),
    index("bots_machine_idx").on(t.machineId),
  ],
);
