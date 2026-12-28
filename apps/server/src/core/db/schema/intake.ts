/** 表单发布后只允许关闭。题目和答案按位置对应，分表保存以便单独统计提交数。 */
import type { Intake, IntakeResults } from "@minibot/protocol/api";
import { pgTable, text, jsonb, boolean, timestamp, index } from "drizzle-orm/pg-core";

/** 随机主键同时用作公开填写链接。 */
export const intakeForms = pgTable("intake_forms", {
  id: text().primaryKey(),
  title: text().notNull(),
  questions: jsonb().$type<Intake["questions"]>().notNull(),
  closed: boolean().notNull().default(false),
  createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
});
/** 匿名回答不关联工作台成员。 */
export const intakeEntries = pgTable(
  "intake_entries",
  {
    id: text().primaryKey(),
    formId: text("form_id")
      .notNull()
      .references(() => intakeForms.id),
    answers: jsonb().$type<IntakeResults["entries"][number]["answers"]>().notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (t) => [index("intake_entries_form").on(t.formId)],
);
