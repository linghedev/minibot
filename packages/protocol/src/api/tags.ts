/** 团队标签按内容类型和主键关联。每次只增删一条关联，保留其他成员同时添加的标签。 */
import { z } from "zod";
import type { FileRef } from "./files.ts";

/** 新建与修改共用同一组颜色和名称限制。 */
export const tagFields = z.object({
  name: z.string().trim().min(1, "请填写标签名称").max(30, "标签名称最多 30 个字符"),
  color: z.enum(["blue", "green", "orange", "red", "gray"]),
});
/** 内容主键只在同类内容中唯一。 */
export const tagChangeSchema = z.discriminatedUnion("action", [
  tagFields.extend({ action: z.literal("create") }),
  tagFields.extend({ action: z.literal("edit"), id: z.string().uuid() }),
  z.object({ action: z.literal("delete"), id: z.string().uuid() }),
  z.object({
    action: z.literal("assign"),
    id: z.string().uuid(),
    kind: z.enum(["chat", "doc", "file"]),
    target: z.string().min(1),
    active: z.boolean(),
  }),
]);
/** 标签颜色由网页主题决定。 */
export type ContentTag = z.infer<typeof tagFields> & { id: string };
/** 单次团队操作。 */
export type TagChange = z.infer<typeof tagChangeSchema>;
/** 文件的原消息可能已经删除，仍可打开文件。 */
export type TagItem = { id: string; title: string; tagIds: string[]; source?: string } & (
  | { kind: "chat"; botId?: string }
  | { kind: "doc" }
  | {
      kind: "file";
      file: FileRef;
      delivery: boolean;
      origin?: { chatId: string; botId?: string; messageId: string };
    }
);
/** 包括未分类内容，供首次打标签使用。 */
export type TagLibrary = { tags: ContentTag[]; items: TagItem[] };
