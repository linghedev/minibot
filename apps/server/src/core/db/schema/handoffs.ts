/** 交接包只追加版本。联合主键让同一版上的并发发布只有一次能成功。 */
import type { PublishHandoff } from "@minibot/protocol/api";
import { integer, jsonb, pgTable, primaryKey, text } from "drizzle-orm/pg-core";
import { createdAt } from "./columns.ts";

/** 署名和正文保留发布时的值，成员离开后仍能查看。 */
export const handoffs = pgTable(
  "handoffs",
  {
    id: text("id").notNull(),
    version: integer("version").notNull(),
    publisher: text("publisher").notNull(),
    createdAt: createdAt(),
    content: jsonb("content").$type<Omit<PublishHandoff, "base">>().notNull(),
  },
  (t) => [primaryKey({ columns: [t.id, t.version] })],
);
