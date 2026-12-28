/** 团队里程碑的整份表单。日期只表示团队时区里的自然日。 */
import { z } from "zod";
import { textField } from "./fields.ts";

/** 新建和编辑共用，负责人为空表示尚未分配。 */
export const milestoneBodySchema = z.object({
  name: textField("里程碑名称", { max: 120 }),
  targetDate: z.iso
    .date({ error: "请填写有效的目标日期" })
    .refine((day) => !day.startsWith("0000"), "请填写有效的目标日期"),
  ownerId: textField("负责人", { max: 128 }).nullable(),
  description: textField("说明", { min: 0, max: 4000 }),
  status: z.enum(["pending", "active", "completed"], { error: "请选择里程碑状态" }),
});
/** 保存时提交全部字段，逾期由当前日期决定。 */
export type MilestoneBody = z.infer<typeof milestoneBodySchema>;
/** 列表和保存结果共用，成员移除后负责人为空。 */
export type Milestone = MilestoneBody & { id: string };
