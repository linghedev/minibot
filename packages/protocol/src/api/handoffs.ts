/** 交接包按发布时的正文和来源名称保存，原资料改名后不影响版本对照。 */
import { z } from "zod";
import { textField } from "./fields.ts";

const section = (label: string) =>
  textField(label, { min: 0, max: 20000 }).refine(
    (value) => !value.includes("\0"),
    "正文包含无效字符",
  );
const source = z.object({
  kind: z.enum(["chat", "bot", "doc", "file"]),
  id: z.string().regex(/^[\w-]{1,160}$/, "资料编号无效"),
  name: textField("资料名称", { max: 512 }).refine(
    (value) => !value.includes("\0"),
    "资料名称包含无效字符",
  ),
});

/** 首次发布省略基准，更新必须指明编辑时看到的版本。 */
export const publishHandoffSchema = z.object({
  base: z.object({ id: z.uuid(), version: z.int().positive().max(2147483646) }).optional(),
  title: textField("交接包标题", { max: 120 }).refine(
    (value) => !value.includes("\0"),
    "标题包含无效字符",
  ),
  background: section("背景").refine(Boolean, "请填写背景"),
  decisions: section("结论"),
  tasks: section("待办"),
  people: section("相关的人和 Bot"),
  resources: section("资料说明"),
  sources: z.array(source).max(100, "最多保留 100 份资料"),
});
/** 草稿只在成员确认发布时提交。 */
export type PublishHandoff = z.infer<typeof publishHandoffSchema>;
/** 同一交接包的各个版本共用页面地址。 */
export type HandoffSummary = {
  id: string;
  version: number;
  title: string;
  publisher: string;
  createdAt: number;
};
/** 正文包含当时保留的来源，点击链接仍按原资料权限访问。 */
export type Handoff = HandoffSummary & Omit<PublishHandoff, "base">;
