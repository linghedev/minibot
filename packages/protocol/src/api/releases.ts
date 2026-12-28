/** 团队发布说明。草稿只在网页编辑，正式版本保存条目和当时的来源名称。 */
import { z } from "zod";
import { textField } from "./fields.ts";

/** 编辑、阅读和导出使用同一顺序。 */
export const releaseSections = ["新增", "改进", "修复", "已知问题"] as const;
const key = z.string().regex(/^[\w-]+$/, "来源编号无效");
const source = z.object({
  kind: z.enum(["对话", "文档", "成果"]),
  id: key,
  label: textField("来源名称", { max: 500 }),
  botId: key.optional(),
  messageId: key.optional(),
});
/** 对话可定位到原消息，成果使用文件编号。 */
export type ReleaseSource = z.infer<typeof source>;
const instant = z.int().min(0).max(8640000000000000);
/** 日期范围按浏览器当地时间换算，结束时间不含在内。 */
export const releaseScopeSchema = z.union([
  z
    .object({ start: instant, end: instant })
    .refine((v) => v.start < v.end, "结束日期不能早于开始日期"),
  z.object({ sources: z.array(source.pick({ kind: true, id: true })).min(1, "请选择来源") }),
]);
/** 选日期或逐个指定来源。 */
export type ReleaseScope = z.infer<typeof releaseScopeSchema>;
/** 更新时携带所依据的版本，避免覆盖其他成员的更新。 */
export const publishReleaseSchema = z.object({
  title: textField("标题", { max: 120 }),
  base: z.object({ id: z.uuid(), version: z.int().positive() }).optional(),
  items: z
    .array(
      z.object({
        id: z.uuid(),
        section: z.enum(releaseSections),
        text: textField("条目内容", { max: 1500 }),
        source: source.optional(),
      }),
    )
    .min(1, "请至少填写一条发布内容")
    .refine((items) => new Set(items.map((i) => i.id)).size === items.length, "条目编号不能重复"),
});
/** 新建时不传原版本。 */
export type PublishRelease = z.infer<typeof publishReleaseSchema>;
/** 同一说明的所有版本共用编号。 */
export type Release = Omit<PublishRelease, "base"> & {
  id: string;
  version: number;
  author: string;
  createdAt: number;
};
/** 草稿超过展示上限时提示缩小范围。 */
export type ReleaseDraft = { items: Release["items"]; truncated: boolean };
/** 只有发布接口写入历史。 */
export type ReleaseApi = {
  "GET /api/releases": { response: Release[] };
  "GET /api/releases/sources": { response: ReleaseSource[] };
  "POST /api/releases/draft": { body: ReleaseScope; response: ReleaseDraft };
  "POST /api/releases": { body: PublishRelease; response: Release };
};
