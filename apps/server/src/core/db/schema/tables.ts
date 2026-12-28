/** 团队共享表。行号独立于显示顺序，修改人保留写入时的名字。 */
import type { TableDefinition } from "@minibot/protocol/api";
import { pgTable, text, serial, jsonb } from "drizzle-orm/pg-core";
import { createdAt, time } from "./columns.ts";
/** 表名也是 Bot 指定目标表的唯一标识。 */
export const sharedTables = pgTable("shared_tables", {
  name: text("name").primaryKey(),
  columns: jsonb("columns").$type<TableDefinition["columns"]>().notNull(),
  createdAt: createdAt(),
});
/** 单元格使用字符串以便 CSV 往返，成员值用账号 ID。 */
export const sharedRows = pgTable("shared_rows", {
  id: serial("id").primaryKey(),
  table: text("table_name")
    .notNull()
    .references(() => sharedTables.name),
  cells: jsonb("cells").$type<Record<string, string>>().notNull(),
  updatedBy: text("updated_by").notNull(),
  updatedAt: time("updated_at").notNull().defaultNow(),
});
