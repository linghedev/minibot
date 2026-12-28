/** 术语候选和 Markdown 表格在本地解析，保留解释里的换行和竖线。 */
import type { TermInput } from "@minibot/protocol/api";

/** 多个说法可用中英文逗号或顿号隔开。 */
export function spellings(value: string) {
  return value
    .split(/[、,，]/)
    .map((s) => s.trim())
    .filter(Boolean);
}

const header = "| 名称 | 解释 | 分类 | 别名 | 不要使用的说法 |";
function encode(value: string) {
  return value
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll("|", "&#124;")
    .replaceAll("\n", "<br>");
}
function decode(value: string) {
  return value
    .trim()
    .replaceAll("<br>", "\n")
    .replaceAll("&#124;", "|")
    .replaceAll("&lt;", "<")
    .replaceAll("&amp;", "&");
}

/** 导出全部已确认条目，列顺序与导入一致。 */
export function termTable(terms: TermInput[]) {
  return [
    header,
    "| --- | --- | --- | --- | --- |",
    ...terms.map(
      (t) =>
        "| " +
        [t.name, t.definition, t.category, t.aliases.join("、"), t.avoided.join("、")]
          .map(encode)
          .join(" | ") +
        " |",
    ),
  ].join("\n");
}

/** 只接受术语表导出的五列表格，避免误把普通文档当术语。 */
export function readTable(source: string): TermInput[] {
  const [title, separator, ...rows] = source.trim().split(/\r?\n/);
  if (
    title?.replaceAll(" ", "") !== header.replaceAll(" ", "") ||
    !separator?.match(/^\|(?:\s*:?-{3,}:?\s*\|){5}$/)
  )
    throw new Error("请使用从术语表导出的 Markdown 表格，可先导出模板");
  return rows.map((row, i) => {
    const cells = row.trim().split("|");
    if (cells.length !== 7 || cells[0] || cells[6]) throw new Error(`第 ${i + 3} 行需要五列`);
    const [, name = "", definition = "", category = "", aliases = "", avoided = ""] =
      cells.map(decode);
    return { name, definition, category, aliases: spellings(aliases), avoided: spellings(avoided) };
  });
}

/** 优先保留定义句，其他候选只给出名称，交给成员补充解释。 */
export function extractTerms(source: string, known: TermInput[]) {
  const seen = new Set(
    known.flatMap((t) => [t.name, ...t.aliases, ...t.avoided]).map((s) => s.toLowerCase()),
  );
  const drafts: TermInput[] = [];
  function add(name: string, definition = "") {
    const key = name.toLowerCase();
    if (!name || seen.has(key) || drafts.length >= 100) return;
    seen.add(key);
    drafts.push({ name, definition, category: "", aliases: [], avoided: [] });
  }
  for (const m of source.matchAll(
    /(?:^|[。！？；\n])\s*[「“《"]?([\p{L}\d_.+-]{2,40}?)[」”》"]?\s*(?:指的是|是指|表示|指代|即为|是|指|[：:])\s*([^。！？；\n]{2,300})/gu,
  ))
    add(m[1]!, m[2]!.trim());
  for (const m of source.matchAll(
    /[「“《"]([^」”》"\n]{2,40})[」”》"]|\b(?:[A-Z][A-Z\d_-]{1,19}|[a-z]+[A-Z][a-zA-Z\d]+)\b/g,
  ))
    add((m[1] ?? m[0]).trim());
  return drafts;
}
