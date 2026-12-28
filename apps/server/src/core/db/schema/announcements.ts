/** 团队公告按内容版本记录回执。成员离开后保留其发布的公告。 */
import { boolean, integer, pgTable, primaryKey, text } from "drizzle-orm/pg-core";
import { users } from "./account.ts";
import { createdAt, id, time } from "./columns.ts";

/** 归档保留正文和最后一版回执。 */
export const announcements = pgTable("announcements", {
  id: id(),
  authorId: text("author_id").references(() => users.id, { onDelete: "set null" }),
  title: text("title").notNull(),
  body: text("body").notNull(),
  pinned: boolean("pinned").notNull(),
  deadline: time("deadline"),
  createdAt: createdAt(),
  updatedAt: time("updated_at"),
  version: integer("version").notNull().default(1),
  archived: boolean("archived").notNull().default(false),
});

/** 每人只保留最近确认的版本。 */
export const announcementReads = pgTable(
  "announcement_reads",
  {
    announcementId: text("announcement_id")
      .notNull()
      .references(() => announcements.id, { onDelete: "cascade" }),
    userId: text("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    version: integer("version").notNull(),
  },
  (t) => [primaryKey({ columns: [t.announcementId, t.userId] })],
);
