/** 工作环境使用任务令牌请求团队配置的网页服务。服务端返回规范化的结果或指示在工作环境内直接获取。 */
import { z } from "zod";
import { webUrlSchema } from "#common/web-url.ts";

/** POST 请求，仅在任务执行期间可用。 */
export const WEB_TOOL_PATH = "/api/runner/web";

/** 同一次调用里的多个查询或网址共用一份提供方配置。 */
export const webToolRequestSchema = z.discriminatedUnion("kind", [
  z.object({
    kind: z.literal("search"),
    queries: z.array(z.string().trim().min(1).max(512)).min(1).max(3),
    count: z.int().min(1).max(5),
  }),
  z.object({ kind: z.literal("fetch"), urls: z.array(webUrlSchema).min(1).max(3) }),
]);

/** 搜索和网页获取工具向服务端提交的参数。 */
export type WebToolRequest = z.infer<typeof webToolRequestSchema>;

/** 由 server 获取时，单次上游响应按字节限制，合规正文不再二次裁剪。 */
export const WEB_RESPONSE_BYTES = 2 * 1024 * 1024;

const page = z.object({
  url: webUrlSchema,
  title: z.string().max(200),
  text: z.string().max(WEB_RESPONSE_BYTES),
});

/** 所有提供方返回同一组字段，结果按输入顺序分组。 */
export const webToolResponseSchema = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("direct") }),
  z.object({ kind: z.literal("results"), results: z.array(z.array(page).max(5)).min(1).max(3) }),
]);

/** 服务端不会把第三方密钥交给工作环境。 */
export type WebToolResponse = z.infer<typeof webToolResponseSchema>;
