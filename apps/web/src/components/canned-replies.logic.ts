/** 管理和插入使用相同的分类与文字匹配规则。 */
import type { CannedReply } from "@minibot/protocol/api";

/** 分类可能已被其他成员删空，此时回到全部分类，保留搜索词。 */
export function filterReplies(items: readonly CannedReply[], filter: string, query: string) {
  const categories = [...new Set(items.map((r) => r.category))].toSorted();
  const category = categories.includes(filter) ? filter : "";
  const needle = query.trim().toLowerCase();
  const visible = items.filter(
    (r) =>
      (!category || r.category === category) &&
      [r.title, r.body].some((s) => s.toLowerCase().includes(needle)),
  );
  return { categories, category, visible };
}
