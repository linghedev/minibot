/** 团队看板的可编辑字段和派发参数。日期按团队时区比较，来源和最近一次处理记录分开保存。 */
import { z } from "zod";
import { textField } from "./fields.ts";

/** 看板从左到右的状态顺序。 */
export const kanbanTodoStatusSchema = z.enum(["open", "doing", "done"], {
  error: "请选择待办状态",
});
const ref = textField("关联编号", { max: 128 }).refine((id) => !id.includes("\0"), "关联编号无效");
/** 负责人整体替换，避免成员和 Bot 同时负责一张卡片。 */
export const kanbanTodoBodySchema = z.object({
  title: textField("标题", { max: 120 }),
  description: textField("详情", { min: 0, max: 8000 }),
  project: textField("项目", { min: 0, max: 60 }),
  due: z.iso
    .date({ error: "请填写有效的截止日期" })
    .refine((date) => !date.startsWith("0000"), "请填写有效的截止日期")
    .nullable(),
  owner: z.object({ kind: z.enum(["bot", "member"]), id: ref }).nullable(),
  sourceId: ref.nullable(),
  status: kanbanTodoStatusSchema,
});
/** 移动卡片只修改状态。 */
export const kanbanTodoMoveSchema = kanbanTodoBodySchema.pick({ status: true });
/** 派发只使用已经保存的待办内容。 */
export const kanbanTodoDispatchSchema = z.object({ botId: ref });
/** 见 kanbanTodoBodySchema。 */
export type KanbanTodoBody = z.infer<typeof kanbanTodoBodySchema>;
/** 最近一次派发的对话入口在改负责人后仍然保留。 */
export type KanbanTodo = KanbanTodoBody & {
  id: string;
  resultBotId: string | null;
  messageId: string | null;
};
