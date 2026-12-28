/** 审核页面与 Markdown 下载共用分类名称和顺序。 */
import type { Meeting } from "@minibot/protocol/api";

/** 按纪要阅读顺序排列。 */
export const sections = [
  ["point", "讨论要点"],
  ["decision", "已拍板的决定"],
  ["task", "待办"],
] as const;

/** 导出不附原文，避免带入未经确认的提议。 */
export function minutes(meeting: Meeting) {
  const lines = ["# " + meeting.title];
  for (const [kind, title] of sections) {
    const entries = meeting.items.filter((i) => i.confirmed && i.kind === kind);
    lines.push("", "## " + title, "");
    if (!entries.length) lines.push("暂无已确认内容");
    for (const i of entries) {
      const task = kind === "task";
      lines.push(
        "- " +
          (task ? (i.done ? "[x] " : "[ ] ") : "") +
          i.text.replaceAll("\n", "\n  ") +
          (task ? `（负责人：${i.owner || "待定"}，截止：${i.due || "待定"}）` : ""),
      );
    }
  }
  return lines.join("\n") + "\n";
}
