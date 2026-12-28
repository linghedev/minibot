/** 团队缺陷表单与接口共用的字段。来源只在创建时指定。 */
import { z } from "zod";

/** 列表和表单按处理顺序显示。 */
export const bugStatuses = ["待处理", "修复中", "已修复", "已关闭"] as const;
/** 从影响最大到最小。 */
export const bugSeverities = ["严重", "高", "中", "低"] as const;
const fields = z.object({
  title: z.string().trim().min(1, "请填写标题").max(160, "标题最多 160 个字"),
  steps: z.string().trim().max(12000, "复现步骤最多 12000 个字"),
  severity: z.enum(bugSeverities, { error: "请选择严重程度" }),
  ownerId: z.string().min(1).nullable(),
});
/** 新缺陷默认待处理，允许暂不指派。 */
export const createBugSchema = fields.extend({ messageId: z.string().min(1).nullable() });
/** 保存时携带打开表单时的版本。 */
export const updateBugSchema = fields.extend({
  status: z.enum(bugStatuses, { error: "请选择状态" }),
  revision: z.number().int().positive(),
});
/** 来源消息由服务端查出所属对话。 */
export type CreateBug = z.infer<typeof createBugSchema>;
/** 重新打开时状态改回待处理。 */
export type UpdateBug = z.infer<typeof updateBugSchema>;
/** 删除原消息后来源为空。 */
export type Bug = UpdateBug & {
  id: string;
  updatedAt: number;
  source: { messageId: string; chatId: string; botId: string | null } | null;
};
