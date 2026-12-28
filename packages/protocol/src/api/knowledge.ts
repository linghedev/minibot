/** 团队知识库的录入、绑定和浏览接口。PDF 以 Base64 传输，其余文件在网页上按 UTF-8 读取。 */
import { z } from "zod";
import { textField } from "./fields.ts";

const title = textField("文档名称", { max: 240 }).regex(/^[^\p{Cc}]+$/u, "文档名称要写在一行里");

/** 建库后需要单独选择可检索的 Bot。 */
export const createKnowledgeSchema = z.object({
  name: textField("知识库名称", { max: 60 }).regex(/^[^\p{Cc}]+$/u, "知识库名称要写在一行里"),
});

/** 网页由服务端读取，文件和粘贴内容都要提供名称。 */
export const knowledgeInputSchema = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("text"), name: title, text: textField("文档内容", { max: 1000000 }) }),
  z.object({
    kind: z.literal("pdf"),
    name: title,
    data: z.string().max(14000000, "PDF 不能超过 10 MB").pipe(z.base64("PDF 编码无效")),
  }),
  z.object({
    kind: z.literal("url"),
    url: z
      .url({ protocol: /^https?$/, hostname: /.+/, error: "请输入完整的 HTTP 或 HTTPS 网址" })
      .max(2048, "网址过长"),
  }),
]);

/** 一次只修改一个 Bot 的绑定。 */
export const knowledgeBindingSchema = z.object({ botId: z.string().min(1), bound: z.boolean() });

/** 网页、PDF 或文字，见 knowledgeInputSchema。 */
export type KnowledgeInput = z.infer<typeof knowledgeInputSchema>;

/** 列表不含正文，展开后按文档取片段。 */
export type KnowledgeBase = {
  id: string;
  name: string;
  botIds: string[];
  documents: { id: string; name: string; url: string | null; count: number }[];
};

/** 片段按原文顺序排列。 */
export type KnowledgeChunk = { position: number; content: string };

/** 所有接口都要求登录。 */
export type KnowledgeApi = {
  "GET /api/knowledge": { response: KnowledgeBase[] };
  "POST /api/knowledge": { body: z.infer<typeof createKnowledgeSchema>; response: { id: string } };
  "POST /api/knowledge/:id/documents": { body: KnowledgeInput; response: { id: string } };
  "GET /api/knowledge/documents/:id": { response: KnowledgeChunk[] };
  "DELETE /api/knowledge/documents/:id": { response: { ok: true } };
  "PATCH /api/knowledge/:id/bindings": {
    body: z.infer<typeof knowledgeBindingSchema>;
    response: { ok: true };
  };
};
