/** 团队值班按日历日期存储，更改团队时区不会移动排好的日期。 */
import { date, pgTable, text } from "drizzle-orm/pg-core";
import { users } from "./account.ts";
import { id } from "./columns.ts";

/** 起止日都属于该班次。成员离队后释放其班次。 */
export const oncallShifts = pgTable("oncall_shifts", {
  id: id(),
  memberId: text("member_id")
    .notNull()
    .references(() => users.id, { onDelete: "cascade" }),
  start: date("start_date").notNull(),
  end: date("end_date").notNull(),
  note: text("note").notNull().default(""),
});
