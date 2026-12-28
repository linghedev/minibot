/** 术语表的写入规则和匹配逻辑由对话界面、任务下发共用。 */
import { z } from "zod";
const spelling = z
  .string()
  .trim()
  .min(1, "请填写术语名称")
  .max(80, "每个说法最多 80 个字")
  .regex(/^[^、,，\r\n]+$/, "单个说法不能含逗号、顿号或换行");
const variants = z.array(spelling).max(20, "每组最多 20 个说法");

/** 所有编辑都保存完整条目，避免把清空的字段当成未修改。 */
export const termSchema = z
  .object({
    name: spelling,
    definition: z.string().trim().min(1, "请填写解释").max(600, "解释最多 600 个字"),
    category: z
      .string()
      .trim()
      .max(40, "分类最多 40 个字")
      .regex(/^[^\r\n]*$/, "分类不能换行"),
    aliases: variants,
    avoided: variants,
  })
  .refine(
    (t) =>
      new Set([t.name, ...t.aliases, ...t.avoided].map((s) => s.toLowerCase())).size ===
      1 + t.aliases.length + t.avoided.length,
    "名称、别名和不要使用的说法不能重复",
  );
/** 待确认条目没有服务端编号。 */
export type TermInput = z.infer<typeof termSchema>;
/** 改名后仍沿用原编号。 */
export type Term = TermInput & { id: string };

/** 英文缩写按完整单词匹配，允许紧邻中文。每个条目只返回一次。 */
export function matchingTerms(terms: readonly Term[], text: string) {
  const lower = text.toLowerCase();
  return terms.filter((t) =>
    [t.name, ...t.aliases, ...t.avoided].some((word) => {
      const key = word.toLowerCase();
      for (let i = lower.indexOf(key); i >= 0; i = lower.indexOf(key, i + 1)) {
        if (/^[a-z0-9_]/.test(key) && /[a-z0-9_]/.test(lower.charAt(i - 1))) continue;
        if (/[a-z0-9_]$/.test(key) && /[a-z0-9_]/.test(lower.charAt(i + key.length))) continue;
        return true;
      }
      return false;
    }),
  );
}
