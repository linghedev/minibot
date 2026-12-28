/** 团队成员之间的单人审批，只记录决定，不触发任务。 */
import { z } from "zod";
import { textField } from "./fields.ts";

/** 从消息发起时只传原消息编号，对话由服务端查出。 */
export const createApprovalSchema = z.object({
  title: textField("事项", { max: 120 }),
  description: textField("说明", { min: 0, max: 5000 }).default(""),
  approverId: z.string().trim().min(1, "请选择审批人"),
  messageId: z.string().trim().min(1, "请选择原消息").optional(),
});
/** 待审批的事项只能决定一次。 */
export const decideApprovalSchema = z.object({
  status: z.enum(["approved", "rejected"], { error: "请选择同意或拒绝" }),
  opinion: textField("审批意见", { min: 0, max: 2000 }).default(""),
});
/** 见 createApprovalSchema。 */
export type CreateApproval = z.infer<typeof createApprovalSchema>;
/** 见 decideApprovalSchema。 */
export type DecideApproval = z.infer<typeof decideApprovalSchema>;
/** 成员移除后省略对应编号，原消息删除后省略来源。 */
export type TeamApproval = {
  id: string;
  title: string;
  description: string;
  requesterId?: string;
  approverId?: string;
  status: "pending" | DecideApproval["status"];
  opinion: string;
  createdAt: number;
  decidedAt?: number;
  source?: { messageId: string; chatId: string; botId?: string };
};
