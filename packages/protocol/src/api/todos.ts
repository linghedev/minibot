/** 团队待办和一层子任务，负责人直接引用团队成员。 */
import { z } from "zod";
import { textField } from "./fields.ts";

/** 待办标题会去掉首尾空白。 */
export const todoBodySchema = z.object({ title: textField("待办标题", { max: 160 }) });
/** 未分配或取消分配时传 null。 */
export const subtaskBodySchema = z.object({
  title: textField("子任务标题", { max: 160 }),
  assigneeId: textField("负责人", { max: 100 }).nullable(),
});
/** 只修改提交的字段，勾选完成不覆盖别人正在改的标题。 */
export const subtaskPatchSchema = subtaskBodySchema
  .partial()
  .extend({ done: z.boolean({ error: "完成状态不正确" }).optional() })
  .refine((value) => Object.keys(value).length > 0, "请选择要修改的内容");
/** 新建时默认未完成。 */
export type SubtaskBody = z.infer<typeof subtaskBodySchema>;
/** 见 subtaskPatchSchema。 */
export type SubtaskPatch = z.infer<typeof subtaskPatchSchema>;
/** 成员被移除后负责人变为 null。 */
export type Subtask = SubtaskBody & { id: string; done: boolean };
/** 子任务按创建顺序排列，含已完成的条目。 */
export type TeamTodo = z.infer<typeof todoBodySchema> & { id: string; subtasks: Subtask[] };
