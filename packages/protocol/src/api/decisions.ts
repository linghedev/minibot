/** 决策草稿只供核对。确认时网页和接口共用字段校验，确认人由会话提供。 */
import { z } from "zod";
const field = (name: string, max: number) =>
  z
    .string()
    .trim()
    .min(1, "请填写" + name)
    .max(max, name + "太长了");
/** 来源必须是已保存的消息，链接只接受网页地址。 */
export const decisionSchema = z.object({
  messageId: field("来源", 128),
  project: field("项目", 100),
  conclusion: field("结论", 500),
  reason: field("理由", 2000),
  maker: field("拍板人", 100),
  links: z
    .array(z.url({ protocol: /^https?$/, error: "请填写有效的 HTTP 或 HTTPS 链接" }))
    .max(12, "最多填写 12 个链接"),
});
/** 成员核对后提交的字段。 */
export type DecisionInput = z.infer<typeof decisionSchema>;
/** 草稿附上按时间排列的讨论原文，供成员对照。 */
export type DecisionDraft = DecisionInput & { discussion: string[] };
/** 推翻必须同时指定替代项。 */
export const replaceDecisionSchema = z.object({ replacedBy: field("替代决策", 128) });
/** 时间为毫秒。原讨论删除后仍可查看决策。 */
export type Decision = Omit<DecisionInput, "messageId"> & {
  id: string;
  source: string | null;
  confirmedBy: string;
  createdAt: number;
  replacedBy: string | null;
  replacedAt: number | null;
};
