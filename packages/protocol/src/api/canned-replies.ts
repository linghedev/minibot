/** 团队常用回复的编辑表单与接口共用校验规则。 */
import { z } from "zod";
import { textField } from "./fields.ts";

/** 新建和编辑都提交完整内容。 */
export const cannedReplyBodySchema = z.object({
  title: textField("标题", { max: 100 }),
  category: textField("分类", { max: 50 }),
  body: textField("正文", { max: 20000 }),
});
/** 插入草稿时只使用正文。 */
export type CannedReplyBody = z.infer<typeof cannedReplyBodySchema>;
/** 同名回复通过编号区分。 */
export type CannedReply = CannedReplyBody & { id: string };
