/** 同一目标的结果一起读写，保存在同一行。 */
import type { GoalBody } from "@minibot/protocol/api";
import { pgTable, text, integer, jsonb, date } from "drizzle-orm/pg-core";
import { id } from "./columns.ts";
import { users } from "./account.ts";
/** 成员离队时清空关联，保留团队的目标和进度。 */
export const goals = pgTable("team_goals", {
  id: id(),
  name: text("name").notNull(),
  description: text("description").notNull(),
  ownerId: text("owner_id").references(() => users.id, { onDelete: "set null" }),
  creatorId: text("creator_id").references(() => users.id, { onDelete: "set null" }),
  deadline: date("deadline").notNull(),
  results: jsonb("results").$type<GoalBody["results"]>().notNull(),
  version: integer("version").default(1).notNull(),
});
