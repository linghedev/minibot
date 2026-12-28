/** 站内催办的请求和个人列表。提醒时间使用毫秒时间戳。 */
import { z } from "zod";
import { textField } from "./fields.ts";

/** 发起人由登录会话决定，直接催成员时省略消息。 */
export const createNudgeBodySchema = z.object({
  recipientId: textField("负责人", { max: 100 }),
  note: textField("催办说明", { max: 500 }),
  remindAt: z
    .int({ error: "请选择提醒时间" })
    .max(253402300799999, "提醒时间超出范围")
    .refine((t) => t > Date.now(), "请选择将来的提醒时间"),
  messageId: textField("消息编号", { max: 100 }).optional(),
});
/** 发起催办时填写的内容。 */
export type CreateNudgeBody = z.infer<typeof createNudgeBodySchema>;
/** 处理和取消共用的路径参数。 */
export const nudgeIdSchema = textField("催办编号", { max: 100 });
/** 只返回自己参与的催办。原消息已删除时不再提供链接。 */
export type Nudge = {
  id: string;
  senderId: string;
  recipientId: string;
  note: string;
  remindAt: number;
  handledAt: number | null;
  source: { messageId: string; chatId: string; botId: string | null } | null;
};
