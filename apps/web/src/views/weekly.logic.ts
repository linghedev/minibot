/** 日期按团队日历加减，导出的来源链接使用当前站点的绝对地址。 */
import { weeklySections, type WeeklyDraft, type WeeklyReport } from "@minibot/protocol/api";
import { fileUrl } from "#lib/files/files.ts";
import type { paths } from "#lib/paths.ts";

/** 传入的是日历日期，UTC 只用来做跨月、跨年的加减。 */
export function shiftDate(start: string, days: number) {
  const date = new Date(start);
  date.setUTCDate(date.getUTCDate() + days);
  return date.toISOString().slice(0, 10);
}

/** 团队所在时区本周的周一。 */
export function monday(zone: string, now = new Date()) {
  const day = new Intl.DateTimeFormat("sv-SE", { timeZone: zone }).format(now);
  return shiftDate(day, -((new Date(day).getUTCDay() + 6) % 7));
}

/** 结束日期也包含在报告中。 */
export function range(start: string) {
  return start + " 至 " + shiftDate(start, 6);
}

type Source = NonNullable<WeeklyDraft["items"][number]["source"]>;
type Paths = ReturnType<typeof paths>;

/** 群聊和 Bot 对话都定位到原消息。 */
export function reference(source: Source, p: Paths) {
  switch (source.kind) {
    case "chat":
      return { label: "群聊", href: p.chatMessage(source.id, source.message) };
    case "bot":
      return { label: "对话", href: p.botMessage(source.id, source.message) };
    case "doc":
      return { label: "文档", href: p.doc(source.id, source.seq) };
    case "file":
      return { label: "文件", href: fileUrl(source.id) };
  }
}

function escapeText(text: string) {
  return text.replace(/[\\`*_{}[\]<>#|~]/g, "\\$&").replace(/\r?\n/g, "  \n  ");
}

/** 按页面顺序导出，手写内容视作纯文本。 */
export function markdown(report: WeeklyReport, p: Paths, origin: string) {
  const lines = ["# 团队周报 · " + range(report.start), "", "整理人：" + escapeText(report.author)];
  for (const section of weeklySections) {
    const items = report.items.filter((item) => item.section === section);
    if (!items.length) continue;
    lines.push("", "## " + section, "");
    for (const item of items) {
      const ref = item.source && reference(item.source, p);
      lines.push(
        "- " +
          escapeText(item.text) +
          (ref ? ` [${ref.label}](${new URL(ref.href, origin).href})` : ""),
      );
    }
  }
  return lines.join("\n") + "\n";
}
