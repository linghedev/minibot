/** 团队知识库独立于 Bot，删除 Bot 只移除绑定。文档按片段存储，词项数组供 GIN 索引检索。 */
import { index, integer, pgTable, primaryKey, text } from "drizzle-orm/pg-core";
import { bots } from "./bots.ts";
import { createdAt, id } from "./columns.ts";

/** 名称在团队内唯一。 */
export const knowledgeBases = pgTable("knowledge_bases", {
  id: id(),
  name: text("name").notNull().unique(),
  createdAt: createdAt(),
});

const baseId = () =>
  text("base_id")
    .notNull()
    .references(() => knowledgeBases.id, { onDelete: "cascade" });

/** 一个 Bot 可以同时使用多个库。 */
export const knowledgeBindings = pgTable(
  "knowledge_bindings",
  {
    baseId: baseId(),
    botId: text("bot_id")
      .notNull()
      .references(() => bots.id, { onDelete: "cascade" }),
  },
  (t) => [primaryKey({ columns: [t.botId, t.baseId] })],
);

/** 网页保留原地址，文件只保留提取出的文字。 */
export const knowledgeDocuments = pgTable("knowledge_documents", {
  id: id(),
  baseId: baseId(),
  name: text("name").notNull(),
  url: text("url"),
  count: integer("count").notNull(),
  createdAt: createdAt(),
});

/** 序号从一开始，展示和引用都用这个序号。 */
export const knowledgeChunks = pgTable(
  "knowledge_chunks",
  {
    documentId: text("document_id")
      .notNull()
      .references(() => knowledgeDocuments.id, { onDelete: "cascade" }),
    position: integer("position").notNull(),
    content: text("content").notNull(),
    terms: text("terms").array().notNull(),
  },
  (t) => [
    primaryKey({ columns: [t.documentId, t.position] }),
    index("knowledge_terms_idx").using("gin", t.terms),
  ],
);
