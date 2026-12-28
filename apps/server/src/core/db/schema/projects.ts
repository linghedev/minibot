/** 项目成员和项目内记录。已有团队资源各自保存唯一归属，移出项目不删除原件。 */
import { boolean, integer, pgTable, primaryKey, text } from "drizzle-orm/pg-core";
import { users } from "./account.ts";
import { createdAt, id } from "./columns.ts";

/** 归档保留项目及全部关联。 */
export const projects = pgTable("projects", {
  id: id(),
  name: text("name").notNull(),
  color: integer("color").notNull(),
  archived: boolean("archived").notNull().default(false),
  createdAt: createdAt(),
});

/** 离开团队时自动移除项目成员身份。 */
export const projectMembers = pgTable(
  "project_members",
  {
    projectId: text("project_id")
      .notNull()
      .references(() => projects.id, { onDelete: "cascade" }),
    userId: text("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
  },
  (t) => [primaryKey({ columns: [t.projectId, t.userId] })],
);

/** 待办和决策随归属迁移，保留最初的记录时间。 */
export const projectNotes = pgTable("project_notes", {
  id: id(),
  projectId: text("project_id")
    .notNull()
    .references(() => projects.id, { onDelete: "cascade" }),
  kind: text("kind", { enum: ["todo", "decision"] }).notNull(),
  title: text("title").notNull(),
  done: boolean("done").notNull().default(false),
  createdAt: createdAt(),
});
