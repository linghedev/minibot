/** 团队共用一份术语表，候选词只留在成员的浏览器里。 */
import { pgTable, text } from "drizzle-orm/pg-core";

/** 名称的规范化值用于阻止并发写入同名术语。 */
export const glossary = pgTable("team_glossary", {
  id: text("id").primaryKey(),
  name: text("name").notNull(),
  nameKey: text("name_key").notNull().unique(),
  definition: text("definition").notNull(),
  category: text("category").notNull(),
  aliases: text("aliases").array().notNull(),
  avoided: text("avoided").array().notNull(),
});
