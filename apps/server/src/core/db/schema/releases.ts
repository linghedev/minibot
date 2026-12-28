/** 团队发布说明按版本追加，来源删除后仍保留已确认的文字和署名。 */
import type { Release } from "@minibot/protocol/api";
import { pgTable, text, integer, jsonb, primaryKey } from "drizzle-orm/pg-core";
import { createdAt } from "./columns.ts";
/** 联合主键保证两人同时更新时只有一个新版本。 */
export const releases = pgTable(
  "release_notes",
  {
    id: text("id").notNull(),
    version: integer("version").notNull(),
    author: text("author").notNull(),
    title: text("title").notNull(),
    items: jsonb("items").$type<Release["items"]>().notNull(),
    createdAt: createdAt(),
  },
  (t) => [primaryKey({ columns: [t.id, t.version] })],
);
