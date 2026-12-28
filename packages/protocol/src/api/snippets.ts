/** 代码片段由团队共享。只整理标题、语言和说明，代码中的空白原样保留。 */
import { z } from "zod";

/** 编辑不改变原消息。 */
export const snippetBodySchema = z.object({
  title: z.string().trim().min(1, "请填写标题").max(120, "标题最多 120 个字符"),
  language: z.string().trim().min(1, "请填写语言").max(60, "语言最多 60 个字符"),
  content: z
    .string()
    .max(100000, "内容最多 100000 个字符")
    .refine((value) => !!value.trim(), "请填写代码内容"),
  description: z.string().trim().max(2000, "说明最多 2000 个字符"),
});
/** 从对话收藏时附带消息编号，对话和 Bot 由服务端查出。 */
export const createSnippetBodySchema = snippetBodySchema.extend({
  messageId: z.string().min(1).optional(),
});
/** 新建片段的表单值。 */
export type CreateSnippetBody = z.infer<typeof createSnippetBodySchema>;
/** 来源消息被删除后返回空来源。 */
export type Snippet = z.infer<typeof snippetBodySchema> & {
  id: string;
  source: { messageId: string; chatId: string; botId: string | null } | null;
};
