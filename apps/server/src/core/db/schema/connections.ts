/**
 * 连接（MCP，D5）的表：连接的设置和成员填的凭证。`owner_bot_id` 为空是团队共享的，有值是那个 Bot 自己的，随 Bot 删除。
 */
import { sql } from "drizzle-orm";
import { boolean, index, jsonb, pgTable, primaryKey, text, uniqueIndex } from "drizzle-orm/pg-core";
import { users } from "./account.ts";
import { bots } from "./bots.ts";
import { createdAt, id, time } from "./columns.ts";

/**
 * 连接（MCP，D5）。`owner_bot_id` 为空是团队共享的。`url`、`headers` 是远程 MCP 服务的地址和请求头。
 * 请求头存 Bot 写的原文（可能含 `${secret:…}`），凭证的值不在这张表里，在 `connection_secrets`，
 * 所以列出连接的接口整行读出来也不会带出凭证。是否连上、出错原因不落库（和机器是否在线一样），以 server 进程里的连接为准；
 * `tools` 是最近一次连上时它提供的工具（`[{ name, description }]`），断开或停用后仍然显示。
 * 同一归属下名称唯一，写法同 `skills`。
 */
export const connections = pgTable(
  "connections",
  {
    id: id(),
    ownerBotId: text("owner_bot_id").references(() => bots.id, { onDelete: "cascade" }),
    name: text("name").notNull(),
    url: text("url").notNull(),
    headers: jsonb("headers").$type<Record<string, string>>().notNull().default({}),
    accessVersion: text("access_version").notNull().default(""),
    enabled: boolean("enabled").notNull().default(true),
    tools: jsonb("tools").$type<{ name: string; description?: string }[]>().notNull().default([]),
    updatedBy: text("updated_by").references(() => bots.id, { onDelete: "set null" }),
    createdAt: createdAt(),
    updatedAt: time("updated_at").notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex("connections_owner_name_unique").on(sql`coalesce(${t.ownerBotId}, '')`, t.name),
  ],
);

/**
 * 成员填的凭证（D5 的 `${secret:NAME}`）。和连接的其他设置分开存，列出连接时只读名称和谁填的，不读 `value`。
 * `value` 是明文（PRD 第 5 节：不做安全隔离；数据库本身就只有 server 能连）。`filled_by` 是填的成员，被删后置空。
 * 只有填过的才有一行；连接引用了、还没有行的就是「还缺的凭证」。
 */
export const connectionSecrets = pgTable(
  "connection_secrets",
  {
    connectionId: text("connection_id")
      .notNull()
      .references(() => connections.id, { onDelete: "cascade" }),
    name: text("name").notNull(),
    value: text("value").notNull(),
    filledBy: text("filled_by").references(() => users.id, { onDelete: "set null" }),
    filledAt: time("filled_at").notNull().defaultNow(),
  },
  (t) => [primaryKey({ columns: [t.connectionId, t.name] })],
);

/** 可回读的公开 MCP 原文。连接或凭证变动后，旧版授权不能再用；连接或 Bot 删除时级联清理。 */
export const mcpResults = pgTable(
  "mcp_results",
  {
    id: id(),
    botId: text("bot_id")
      .notNull()
      .references(() => bots.id, { onDelete: "cascade" }),
    sessionId: text("session_id").notNull(),
    connectionId: text("connection_id")
      .notNull()
      .references(() => connections.id, { onDelete: "cascade" }),
    accessVersion: text("access_version").notNull(),
    tool: text("tool").notNull(),
    content: text("content").notNull(),
    createdAt: createdAt(),
  },
  (t) => [
    index("mcp_results_session").on(t.botId, t.sessionId, t.createdAt),
    index("mcp_results_expiry").on(t.createdAt),
  ],
);
