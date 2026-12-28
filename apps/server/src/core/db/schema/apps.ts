/**
 * 应用目录、不可变版本和操作记录属于团队。业务数据由各运行环境按应用保存，
 * 回退只切换指针，不会把正式库恢复到某个旧时间点。
 */
import type { AppProject } from "@minibot/protocol";
import type { AppPermissions, HostedApp } from "@minibot/protocol/api";
import { sql } from "drizzle-orm";
import {
  boolean,
  check,
  index,
  integer,
  jsonb,
  pgTable,
  primaryKey,
  text,
} from "drizzle-orm/pg-core";
import { users } from "./account.ts";
import { bots } from "./bots.ts";
import { createdAt, id, time } from "./columns.ts";

/** 只有创建成员能管理。成员离开后保留版本供恢复，应用入口和权限立即失效。 */
export const hostedApps = pgTable(
  "hosted_apps",
  {
    id: id(),
    ownerId: text("owner_id").references(() => users.id, { onDelete: "set null" }),
    botId: text("bot_id").references(() => bots.id, { onDelete: "set null" }),
    name: text("name").notNull(),
    slug: text("slug").notNull().unique(),
    description: text("description").notNull().default(""),
    // backend 固定记录业务数据的归属。仅执行代码的位置可以在不中断数据连续性的情况下更换。
    backend: text("backend").notNull(),
    runtimeBackend: text("runtime_backend"),
    access: text("access").$type<HostedApp["access"]>().notNull().default("team"),
    memberIds: jsonb("member_ids").$type<string[]>().notNull().default([]),
    permissions: jsonb("permissions").$type<AppPermissions>().notNull(),
    enabled: boolean("enabled").notNull().default(true),
    activeVersion: integer("active_version"),
    previewVersion: integer("preview_version"),
    latestVersion: integer("latest_version").notNull().default(0),
    createdAt: createdAt(),
    updatedAt: time("updated_at").notNull().defaultNow(),
  },
  (t) => [
    check("hosted_apps_access", sql`${t.access} in ('private','team','members','public')`),
    index("hosted_apps_owner").on(t.ownerId),
  ],
);

/** 置顶属于访问成员。应用或成员被删除后数据库自动清理，暂时停用不丢失偏好。 */
export const appPins = pgTable(
  "app_pins",
  {
    memberId: text("member_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    appId: text("app_id")
      .notNull()
      .references(() => hostedApps.id, { onDelete: "cascade" }),
    createdAt: createdAt(),
  },
  (t) => [primaryKey({ columns: [t.memberId, t.appId] }), index("app_pins_app").on(t.appId)],
);

/** 保存源码和构建产物，重启或回退不需要重新解析依赖。仅 publishedAt 可以从空写为首次发布时间。 */
export const appReleases = pgTable(
  "app_releases",
  {
    appId: text("app_id")
      .notNull()
      .references(() => hostedApps.id, { onDelete: "cascade" }),
    version: integer("version").notNull(),
    summary: text("summary").notNull(),
    tools: jsonb("tools").$type<string[]>().notNull(),
    files: jsonb("files").$type<AppProject["files"]>().notNull(),
    html: text("html").notNull(),
    code: text("code").notNull(),
    createdAt: createdAt(),
    publishedAt: time("published_at"),
  },
  (t) => [primaryKey({ columns: [t.appId, t.version] })],
);

/** 管理者可查看发布、回退和失败记录。禁止写入请求正文和凭证。 */
export const appEvents = pgTable(
  "app_events",
  {
    id: id(),
    appId: text("app_id")
      .notNull()
      .references(() => hostedApps.id, { onDelete: "cascade" }),
    message: text("message").notNull(),
    createdAt: createdAt(),
  },
  (t) => [index("app_events_recent").on(t.appId, t.createdAt)],
);
