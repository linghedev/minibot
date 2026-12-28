/** 团队迭代按自然日计划，日期不带时间和时区。 */
import { z } from "zod";
import { textField } from "./fields.ts";

const day = z.iso
  .date({ error: "请填写有效日期" })
  .refine((d) => !d.startsWith("0000"), "请填写有效日期");

/** 首尾两天都计入迭代。 */
export const sprintSchema = z
  .object({
    name: textField("迭代名称", { max: 100 }),
    start: day,
    end: day,
    goal: textField("本轮目标", { max: 1000 }),
  })
  .refine((s) => s.start <= s.end, "结束日期不能早于开始日期");
/** 新建迭代的必填内容。 */
export type SprintInput = z.infer<typeof sprintSchema>;
/** 预估工时可以包含小数。 */
export const sprintItemSchema = z.object({
  sprintId: z.uuid("请选择迭代"),
  title: textField("事项标题", { max: 200 }),
  ownerId: z.uuid("请选择负责人"),
  hours: z
    .number({ error: "请填写预估工时" })
    .positive("预估工时必须大于 0")
    .max(10000, "预估工时不能超过 10000 小时")
    .multipleOf(0.01, "预估工时最多两位小数"),
});
/** 新事项默认未开始。 */
export type SprintItemInput = z.infer<typeof sprintItemSchema>;
/** 状态可以回退。 */
export const sprintStatusSchema = z.object({
  id: z.uuid("请选择事项"),
  status: z.enum(["todo", "doing", "done"], { error: "请选择事项状态" }),
});
/** 只更改指定事项的状态。 */
export type SprintStatusChange = z.infer<typeof sprintStatusSchema>;
/** 成员移除后保留事项。 */
export type SprintItem = Omit<SprintItemInput, "ownerId"> &
  SprintStatusChange & { ownerId: string | null };
/** 包含全部事项，按加入顺序显示。 */
export type Sprint = SprintInput & { id: string; items: SprintItem[] };
