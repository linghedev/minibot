/** 阻塞的输入和列表。来源只收消息编号，由服务端找出对应的对话。 */
import { z } from "zod";
import { textField } from "./fields.ts";

/** 跟进人必须是现有成员。 */
export const createBlockerSchema = z.object({
  problem: textField("阻塞原因", { max: 2000 }),
  impact: textField("影响范围", { max: 1000 }),
  ownerId: textField("跟进人", { max: 128 }),
  messageId: textField("来源消息", { max: 128 }).optional(),
});
/** 新建阻塞的表单字段。 */
export type CreateBlocker = z.infer<typeof createBlockerSchema>;
/** 不填结果也可解除。 */
export const resolveBlockerSchema = z.object({
  result: textField("解除结果", { min: 0, max: 2000 }).optional(),
});
/** 已解除的阻塞按解除时刻计算时长。 */
export type Blocker = {
  id: string;
  problem: string;
  impact: string;
  ownerId: string | null;
  createdAt: number;
  resolvedAt: number | null;
  result: string | null;
  source: { messageId: string; chatId: string; botId: string | null } | null;
};

/** 解除请求可省略结果。 */
export type ResolveBlocker = z.infer<typeof resolveBlockerSchema>;
