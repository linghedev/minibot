/**
 * 全团队设置的表，团队记忆（D6）也存在这里。
 */
import type { WebSettingsInput } from "@minibot/protocol/api";
import { sql } from "drizzle-orm";
import { boolean, check, integer, jsonb, pgTable, text } from "drizzle-orm/pg-core";
import { bots } from "./bots.ts";
import { time } from "./columns.ts";

/**
 * 全团队的设置，只有 `id = 1` 这一行，第一次启动时插入。`join_key` 第一次启动时生成，成员在网页上更换时换成新的；`default_model` 为空表示还没选；
 * `host_bot_created` 记录「主机」Bot 是否已经自动建过，建过之后即使被删也不再建（PRD D-8）。
 * `web_tools` 包含服务端调用提供方的密钥，未配置时为 null。
 * 团队记忆由 Bot 用 `team_memory` 工具改（D6）：`team_memory_updated_at` 是最后一次改的时间，`team_memory_updated_by` 是改它的 Bot，
 * 那个 Bot 被删后置空、时间留着。
 */
export const settings = pgTable(
  "settings",
  {
    id: integer("id").primaryKey().default(1),
    joinKey: text("join_key").notNull(),
    teamMemory: text("team_memory").notNull().default(""),
    teamMemoryUpdatedAt: time("team_memory_updated_at"),
    teamMemoryUpdatedBy: text("team_memory_updated_by").references(() => bots.id, {
      onDelete: "set null",
    }),
    webTools: jsonb("web_tools").$type<WebSettingsInput>(),
    appBackend: text("app_backend").notNull().default("local"),
    defaultModel: text("default_model"),
    defaultTimezone: text("default_timezone").notNull(),
    hostBotCreated: boolean("host_bot_created").notNull().default(false),
  },
  (t) => [check("settings_single_row_check", sql`${t.id} = 1`)],
);
