/** 团队共用迭代计划。移除成员时保留计划和进度。 */
import { pgTable, text, date, doublePrecision, index } from "drizzle-orm/pg-core";
import type { SprintItem } from "@minibot/protocol/api";
import { id, createdAt } from "./columns.ts";
import { users } from "./account.ts";
/** 日期只存团队日历上的年月日。 */
export const sprints = pgTable("sprints", {
  id: id(),
  name: text("name").notNull(),
  start: date("start_date").notNull(),
  end: date("end_date").notNull(),
  goal: text("goal").notNull(),
  createdAt: createdAt(),
});
/** 每项独立更新，避免同时操作时覆盖其他事项。 */
export const sprintItems = pgTable(
  "sprint_items",
  {
    id: id(),
    sprintId: text("sprint_id")
      .notNull()
      .references(() => sprints.id, { onDelete: "cascade" }),
    title: text("title").notNull(),
    ownerId: text("owner_id").references(() => users.id, { onDelete: "set null" }),
    hours: doublePrecision("hours").notNull(),
    status: text("status").$type<SprintItem["status"]>().notNull().default("todo"),
    createdAt: createdAt(),
  },
  (t) => [index("sprint_items_sprint_idx").on(t.sprintId)],
);
