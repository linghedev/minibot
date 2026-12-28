/** 团队共享里程碑。目标日期不带时间，负责人离开后保留里程碑。 */
import type { MilestoneBody } from "@minibot/protocol/api";
import { date, pgTable, text } from "drizzle-orm/pg-core";
import { users } from "./account.ts";
import { id } from "./columns.ts";

/** 日期直接以年月日读写，避免经过浏览器或数据库的时区转换。 */
export const milestones = pgTable("milestones", {
  id: id(),
  name: text("name").notNull(),
  targetDate: date("target_date").notNull(),
  ownerId: text("owner_id").references(() => users.id, { onDelete: "set null" }),
  description: text("description").notNull(),
  status: text("status").$type<MilestoneBody["status"]>().notNull(),
});
