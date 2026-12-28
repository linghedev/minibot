/** 保存原文摘要，原文删除后仍可清理个人标记。 */
import { boolean, jsonb, pgTable, text, uniqueIndex } from "drizzle-orm/pg-core";
import type { SaveInput, SavedSource } from "@minibot/protocol/api";
import { users } from "./account.ts";
import { id, createdAt } from "./columns.ts";
/** JSONB 的相等比较不依赖目标字段顺序。 */
export const savedItems = pgTable(
  "saved_items",
  {
    id: id(),
    ownerId: text("owner_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    target: jsonb("target").$type<SaveInput["target"]>().notNull(),
    summary: jsonb("summary").$type<SavedSource>().notNull(),
    mode: text("mode", { enum: ["later", "private", "team"] }).notNull(),
    note: text("note").notNull(),
    done: boolean("done").notNull().default(false),
    createdAt: createdAt(),
  },
  (t) => [uniqueIndex("saved_owner_target").on(t.ownerId, t.target)],
);
