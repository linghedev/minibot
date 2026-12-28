/** 每个部署对应一个团队，成员共用同一份常用回复。 */
import { pgTable, text } from "drizzle-orm/pg-core";
import { id } from "./columns.ts";

/** 分类直接随回复保存，最后一条移走后该分类自然消失。 */
export const cannedReplies = pgTable("canned_replies", {
  id: id(),
  title: text("title").notNull(),
  category: text("category").notNull(),
  body: text("body").notNull(),
});
