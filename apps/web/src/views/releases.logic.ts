/** 发布说明的来源定位、版本对照和 Markdown 导出。下载后仍能用绝对地址打开团队来源。 */
import { releaseSections, type Release, type ReleaseSource } from "@minibot/protocol/api";
import { fileUrl } from "#lib/files/files.ts";
import type { paths } from "#lib/paths.ts";
type Paths = ReturnType<typeof paths>;
/** 对话优先定位到消息，文件链接直接下载。 */
export function sourceUrl(p: Paths, s: ReleaseSource) {
  if (s.kind === "文档") return p.doc(s.id);
  if (s.kind === "成果") return fileUrl(s.id);
  if (s.botId) return s.messageId ? p.botMessage(s.botId, s.messageId) : p.bot(s.botId);
  return s.messageId ? p.chatMessage(s.id, s.messageId) : p.chat(s.id);
}
const sourceKey = (s?: ReleaseSource) => s && [s.kind, s.id, s.messageId, s.label].join("/");
const describe = (i: Release["items"][number]) => i.section + " · " + i.text;
/** 条目保留编号，改写或换分类时能同时展示前后两段文字。 */
export function changes(before: Release, after: Release) {
  const rows = [{ id: "title", old: before.title, next: after.title }];
  for (const item of after.items) {
    const old = before.items.find((i) => i.id === item.id);
    if (old && sourceKey(old.source) !== sourceKey(item.source)) {
      rows.push({
        id: item.id,
        old: describe(old) + " · " + (old.source?.label ?? "无来源"),
        next: describe(item) + " · " + (item.source?.label ?? "无来源"),
      });
    } else rows.push({ id: item.id, old: old ? describe(old) : "", next: describe(item) });
  }
  for (const item of before.items)
    if (!after.items.some((i) => i.id === item.id))
      rows.push({ id: item.id, old: describe(item), next: "" });
  return rows.filter((r) => r.old !== r.next);
}
function plain(value: string) {
  return value.replace(/[\r\n]+/g, " ").replace(/[\\[\]*_`<>]/g, "\\$&");
}
/** 只导出当前选中的版本，空分类也保留标题。 */
export function markdown(note: Release, p: Paths, origin: string) {
  const lines = ["# " + plain(note.title), ""];
  for (const section of releaseSections) {
    lines.push("## " + section, "");
    const items = note.items.filter((i) => i.section === section);
    if (!items.length) lines.push("暂无");
    for (const { text, source } of items)
      lines.push(
        "- " +
          plain(text) +
          (source
            ? " [" + plain(source.label) + "](" + new URL(sourceUrl(p, source), origin).href + ")"
            : ""),
      );
    lines.push("");
  }
  return lines.join("\n");
}
