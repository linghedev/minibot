/** 团队工时。保留填报时的成员编号和姓名，移除成员后仍能按原成员汇总历史投入。 */
import { date, integer, pgTable, text } from "drizzle-orm/pg-core";
import { id, createdAt } from "./columns.ts";
/** 日期按成员选择的自然日保存，不随查看者时区换算。 */
export const timeLogs = pgTable("time_logs", {
  id: id(),
  memberId: text("member_id").notNull(),
  memberName: text("member_name").notNull(),
  date: date("date").notNull(),
  item: text("item").notNull(),
  minutes: integer("minutes").notNull(),
  note: text("note").notNull(),
  createdAt: createdAt(),
});
