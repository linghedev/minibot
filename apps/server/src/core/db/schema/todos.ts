/** 团队共用待办。成员离开时保留子任务并清空负责人。 */
import { boolean, index, pgTable, text } from "drizzle-orm/pg-core";
import { users } from "./account.ts";
import { createdAt, id } from "./columns.ts";

import { kanbanTodos as todos } from "./kanbanTodos.ts";
/** 只允许一层子任务。 */
export const subtasks = pgTable(
  "todo_subtasks",
  {
    id: id(),
    todoId: text("todo_id")
      .notNull()
      .references(() => todos.id, { onDelete: "cascade" }),
    title: text("title").notNull(),
    assigneeId: text("assignee_id").references(() => users.id, { onDelete: "set null" }),
    done: boolean("done").notNull().default(false),
    createdAt: createdAt(),
  },
  (t) => [index("todo_subtasks_parent_idx").on(t.todoId)],
);
