/** 团队日历的手工记录。日期按自然日保存，负责人用前缀区分成员和 Bot。 */
import { z } from "zod";

/** 新建时必须指定现有负责人。 */
export const calendarBodySchema = z.object({
  title: z.string().trim().min(1, "请输入标题").max(120, "标题最多 120 个字"),
  day: z.iso.date("请选择有效日期"),
  owner: z.string().regex(/^(member|bot):.+$/, "请选择负责人"),
  kind: z.enum(["todo", "content"]),
  note: z.string().trim().max(2000, "备注最多 2000 个字"),
});
/** 标记完成或重新打开，重复设置同一状态不会反转。 */
export const calendarStatusSchema = z.object({ done: z.boolean() });
/** 日期不做时区转换。 */
export type CalendarBody = z.infer<typeof calendarBodySchema>;
/** 负责人被移除时仍保留原记录。 */
export type CalendarRecord = CalendarBody & { id: string; done: boolean };
