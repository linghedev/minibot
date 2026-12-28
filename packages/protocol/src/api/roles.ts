/** 团队分工和成员待办。搜索与交接使用同一套匹配规则，明确排除的事项优先。 */
import { z } from "zod";

const field = z.string().trim().max(300, "每项最多填写 300 个字符");
/** 空字符串清掉这一项，三项一起保存。 */
export const roleSchema = z.object({ owns: field, skills: field, avoid: field });
/** 由成员填写的分工，不含署名和编辑时间。 */
export type RoleBody = z.infer<typeof roleSchema>;
/** 署名保留编辑时的名字，成员离开后仍可查看。 */
export type RoleRecord = RoleBody & { editor: string; updatedAt: number };
/** 未填写过分工时记录为空。 */
export type TeamRole = {
  kind: "member" | "bot";
  id: string;
  name: string;
  role: RoleRecord | null;
};
/** 由登录成员为指定成员创建待办。 */
export const handoffSchema = z.object({
  memberId: z.string().min(1, "请选择成员"),
  task: field.min(1, "请填写待办"),
});
/** 分派时只需接收人和待办正文。 */
export type HandoffBody = z.infer<typeof handoffSchema>;
/** 团队可见的未完成待办。 */
export type RoleHandoff = HandoffBody & { id: string; sender: string };

function clean(value: string) {
  return value
    .toLowerCase()
    .replace(
      /谁负责|哪个\s*bot|哪位成员|该找谁|找谁|负责|擅长|帮我|请|做|一下|[\s，。？！、,.!?]/gu,
      "",
    );
}
// “整理竞品”和“竞品整理”都按“竞品”查，避免把“整理报表”也推荐进来。
function keywords(text: string) {
  const topic = text.replace(/整理|处理|安排|相关|工作|任务|版本/gu, "");
  return topic.length >= 2 ? topic : text;
}
function matches(value: string, query: string) {
  return value.split(/[，,、；;。\n]/u).some((item) => {
    const term = clean(item);
    return (
      term &&
      query &&
      (term.includes(query) || query.includes(term) || query.includes(keywords(term)))
    );
  });
}
/** 排除项不作为推荐理由。未填分工和未匹配分别处理。 */
function roleMatch(entry: TeamRole, text: string) {
  const q = clean(text);
  const role = entry.role;
  if (!role || !(role.owns || role.skills || role.avoid)) return "empty";
  if (matches(role.avoid, q)) return "avoid";
  if (matches(role.owns, q)) return "owns";
  if (matches(role.skills, q)) return "skills";
  return "unknown";
}
/** 按负责、擅长排序，允许直接搜名字。 */
export function searchRoles(entries: TeamRole[], text: string) {
  const q = text.trim();
  if (!q) return entries;
  const rank = (entry: TeamRole) => {
    if (
      (/哪个\s*bot/i.test(q) && entry.kind !== "bot") ||
      (q.includes("哪位成员") && entry.kind !== "member")
    )
      return 0;
    if (entry.name.toLowerCase().includes(q.toLowerCase())) return 3;
    const match = roleMatch(entry, q);
    return match === "owns" ? 2 : match === "skills" ? 1 : 0;
  };
  return entries
    .map((entry) => ({ entry, score: rank(entry) }))
    .filter((item) => item.score > 0)
    .toSorted((a, b) => b.score - a.score)
    .map((item) => item.entry);
}
/** 只返回提示，调用方始终可以继续交接。 */
export function roleWarning(entry: TeamRole, text: string) {
  if (!text.trim()) return;
  const match = roleMatch(entry, text);
  if (match === "avoid") return "分工中注明了不接「" + entry.role?.avoid + "」";
  if (match === "unknown" && (entry.role?.owns || entry.role?.skills))
    return "已登记的分工与这件事没有明显匹配";
}
