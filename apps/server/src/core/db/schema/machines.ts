/**
 * 机器的表。机器是否在线不落库，以 hub 里有没有它的连接为准：落库的话 server 异常退出后会留下错的值。
 */
import { boolean, pgTable, text } from "drizzle-orm/pg-core";
import { createdAt, time } from "./columns.ts";

/**
 * 机器。`id` 是 runner 在 `hello` 里报的 `machineId`，`workspace` 由服务端记录部署者的工作环境授权。
 * `last_seen_at` 在连上和断开时更新。`credential_hash` 是这台机器的机器凭证的 SHA-256（十六进制），凭证本身只在加入时发给 runner 一次，
 * 不存；行删掉（移除机器）凭证就作废了。
 */
export const machines = pgTable("machines", {
  id: text("id").primaryKey(),
  name: text("name").notNull(),
  os: text("os").notNull(),
  arch: text("arch").notNull(),
  runnerVersion: text("runner_version").notNull(),
  isHost: boolean("is_host").notNull().default(false),
  workspace: boolean("workspace").notNull().default(false),
  credentialHash: text("credential_hash").notNull(),
  lastSeenAt: time("last_seen_at").notNull().defaultNow(),
  createdAt: createdAt(),
});
