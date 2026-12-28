/** 标签归团队。每条关联恰好指向一项内容，任一端删除都只清理关联。 */
import type { ContentTag } from "@minibot/protocol/api";
import { sql } from "drizzle-orm";
import { check, pgTable, text, unique } from "drizzle-orm/pg-core";
import { id } from "./columns.ts";
import { channels } from "./chats.ts";
import { documents } from "./docs.ts";
import { files } from "./files.ts";

/** 重命名不改变已有的关联。 */
export const contentTags = pgTable("content_tags", {
  id: id(),
  name: text("name").notNull().unique(),
  color: text("color").$type<ContentTag["color"]>().notNull(),
});
/** 交付文件与消息附件共用文件主键。 */
export const tagLinks = pgTable(
  "tag_links",
  {
    id: id(),
    tagId: text("tag_id")
      .notNull()
      .references(() => contentTags.id, { onDelete: "cascade" }),
    chat: text("chat_id").references(() => channels.id, { onDelete: "cascade" }),
    doc: text("doc_id").references(() => documents.id, { onDelete: "cascade" }),
    file: text("file_id").references(() => files.id, { onDelete: "cascade" }),
  },
  (t) => [
    check("tag_links_one_target", sql`num_nonnulls(${t.chat},${t.doc},${t.file}) = 1`),
    unique().on(t.tagId, t.chat),
    unique().on(t.tagId, t.doc),
    unique().on(t.tagId, t.file),
  ],
);
