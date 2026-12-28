/** 每人每天一份站会。保留提交时的署名和账号标识，移除账号后仍能回看。 */
import { date, pgTable, primaryKey, text } from "drizzle-orm/pg-core";

/** 日期按团队时区确定，不随阅读者的时区改变。 */
export const standups = pgTable(
  "daily_standups",
  {
    day: date("day").notNull(),
    memberId: text("member_id").notNull(),
    name: text("name").notNull(),
    yesterday: text("yesterday").notNull(),
    today: text("today").notNull(),
    blockers: text("blockers").notNull(),
  },
  (t) => [primaryKey({ columns: [t.day, t.memberId] })],
);
