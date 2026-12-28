/** 团队需求池共用的表单和响应。来源消息在创建后固定，状态变更保留上次不做的原因。 */
import { z } from "zod";

/** 顺序与评估流程一致。 */
export const requestStatuses = ["待评估", "已采纳", "进行中", "已完成", "不做"] as const;
/** 列表按此顺序排列。 */
export const requestPriorities = ["高", "中", "低"] as const;

const fields = z.object({
  title: z.string().trim().min(1, "请填写需求标题").max(160, "需求标题最多 160 个字符"),
  description: z.string().trim().max(100000, "需求说明最多 10 万个字符"),
  source: z.string().trim().max(300, "来源最多 300 个字符"),
  proposer: z.string().trim().max(160, "提出人最多 160 个字符"),
  priority: z.enum(requestPriorities, { error: "请选择优先级" }),
});
/** 对话入口只传消息编号，由服务端查出所属对话。 */
export const createRequestSchema = fields.extend({ messageId: z.string().min(1).optional() });
/** 保存时带上打开详情时的版本，避免覆盖其他成员的评估。 */
export const updateRequestSchema = fields.extend({
  version: z.int().positive(),
  status: z.enum(requestStatuses, { error: "请选择需求状态" }),
  reason: z.string().trim().max(2000, "不做的原因最多 2000 个字符"),
  followUp: z.string().trim().max(5000, "后续动作最多 5000 个字符"),
});
/** 新建需求时可预填消息内容。 */
export type CreateRequest = z.infer<typeof createRequestSchema>;
/** 需求详情表单的可编辑字段。 */
export type UpdateRequest = z.infer<typeof updateRequestSchema>;
/** 原消息被删除后保留收录的文字，隐藏定位链接。 */
export type PoolRequest = UpdateRequest & {
  id: string;
  origin: { messageId: string; chatId: string; botId: string | null } | null;
};
