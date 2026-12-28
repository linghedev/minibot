/** 导出使用与回顾页面相同的分类顺序和署名，成员填写的内容按纯文本处理。 */
import { retroKinds, retroStates, type Retro, type RetroEntry } from "@minibot/protocol/api";
/** 三列的顺序固定。 */
export const kinds = Object.keys(retroKinds) as RetroEntry["kind"][];
function plain(text: string) {
  return text.replace(/[\\`*_{}[\]<>#+!|~]/g, "\\$&").replace(/\r?\n/g, "  \n  ");
}
/** 生成可直接存为 Markdown 的正式记录，不包含内部编号。 */
export function retroMarkdown(row: Retro) {
  const lines = [
    "# " + plain(row.title),
    "",
    row.start + " 至 " + row.end + " · 主持人 " + plain(row.hostName),
  ];
  for (const kind of kinds) {
    lines.push("", "## " + retroKinds[kind], "");
    const entries = row.entries.filter((e) => e.kind === kind);
    if (!entries.length) lines.push("暂无");
    for (const e of entries) {
      const details = [plain(e.author ?? "匿名")];
      if (e.count > 1) details.push(`合并 ${e.count} 条`);
      if (kind === "action")
        details.push("负责人 " + plain(e.owner?.name ?? "未指定"), retroStates[e.status]);
      lines.push("- " + plain(e.text) + "（" + details.join(" · ") + "）");
    }
  }
  return lines.join("\n") + "\n";
}
