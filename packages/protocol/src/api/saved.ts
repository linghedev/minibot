/** 标记的目标只含原文定位信息。可见范围与用途合并，稍后处理始终属于个人。 */
import { z } from "zod";
const id = z.string().min(1).max(256);
const target = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("message"), id }),
  z.object({ kind: z.literal("file"), id }),
  z.object({ kind: z.literal("doc"), id, seq: z.int().positive().optional() }),
  z.object({
    kind: z.literal("task"),
    id,
    dataset: id,
    row: id,
    seq: z.int().positive().optional(),
  }),
]);
/** 重复标记同一个目标会更新用途和备注。 */
export const saveSchema = z.object({
  target,
  mode: z.enum(["later", "private", "team"]),
  note: z.string().trim().max(240, "备注最多 240 个字符"),
});
/** 处理状态独立于原文里的待办状态。 */
export const savedStatusSchema = z.object({ done: z.boolean() });
/** 只接受当前成员自己的操作。 */
export type SaveInput = z.infer<typeof saveSchema>;
/** 保存当时的摘要和来源，文件可能已失去原对话。 */
export type SavedSource = {
  title: string;
  source: string;
  chatId?: string;
  botId?: string;
  messageId?: string;
};
/** 团队成员只读其他人的收藏。 */
export type SavedItem = SaveInput &
  SavedSource & { id: string; ownerId: string; owner: string; createdAt: number; done: boolean };
