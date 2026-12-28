/**
 * 每条例行任务只保留当前监控的一份状态。删除任务时级联清理，原文和访问凭证都不写入这里。
 */
import { boolean, integer, jsonb, pgTable, text } from "drizzle-orm/pg-core";
import { time } from "./columns.ts";
import { routines } from "./routines.ts";

/** 检查开始先替换 ticket，只有最后一次检查能写回。失败时保留上次成功的条件和时间。 */
export const sourceWatchStates = pgTable("source_watch_states", {
  routineId: text("routine_id")
    .primaryKey()
    .references(() => routines.id, { onDelete: "cascade" }),
  revision: integer("revision").notNull(),
  ticket: text("ticket").notNull(),
  failed: boolean("failed").notNull().default(false),
  baselineAt: time("baseline_at"),
  checkedAt: time("checked_at"),
  snapshot: jsonb("snapshot").$type<{
    identity?: string;
    digest?: string;
    ids?: string[];
    baseline?: number;
    value?: number;
    matched?: boolean;
  }>(),
});
