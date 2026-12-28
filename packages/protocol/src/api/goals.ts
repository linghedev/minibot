/** 团队目标按整组结果保存，截止日是成员日历上的日期。 */
import { z } from "zod";

/** 当前值可以超过目标，目标值必须为正才能计算比例。 */
export const goalBodySchema = z.object({
  name: z.string().trim().min(1, "请填写目标名称").max(120, "目标名称最多 120 字"),
  ownerId: z.string().min(1, "请选择负责人"),
  deadline: z.iso.date("请选择截止日期"),
  description: z.string().trim().max(4000, "说明最多 4000 字"),
  results: z
    .array(
      z.object({
        name: z.string().trim().min(1, "请填写结果名称").max(120, "结果名称最多 120 字"),
        current: z.number("请填写当前值").nonnegative("当前值不能为负数"),
        target: z.number("请填写目标值").positive("目标值必须大于 0"),
      }),
    )
    .min(1, "请添加可衡量的结果")
    .max(30, "最多填写 30 条结果")
    .refine(
      (rows) => new Set(rows.map((r) => r.name)).size === rows.length,
      "请为每条结果填写不同的名称",
    ),
});
/** 新建目标时提交的字段。 */
export type GoalBody = z.infer<typeof goalBodySchema>;
/** 修改时带上读取时的版本，防止覆盖其他成员的更新。 */
export const editGoalSchema = goalBodySchema.extend({ version: z.int().positive() });
/** 负责人或创建者离队后保留目标。 */
export type Goal = Omit<GoalBody, "ownerId"> & {
  id: string;
  ownerId: string | null;
  creatorId: string | null;
  version: number;
};
