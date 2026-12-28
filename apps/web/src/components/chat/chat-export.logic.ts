/** 将对话里可分享的正文和文件名整理为 Markdown，时间按浏览器本地时区显示和筛选。 */
import type { Message } from "@minibot/protocol/api";

type Directory = Record<"members" | "bots", ReadonlyMap<string, { name: string }>>;
type Entry = { id: string; time: string; speaker: string; body: string };

const two = (value: number) => String(value).padStart(2, "0");
function localTime(ms: number) {
  const date = new Date(ms);
  return `${date.getFullYear()}-${two(date.getMonth() + 1)}-${two(date.getDate())} ${two(date.getHours())}:${two(date.getMinutes())}:${two(date.getSeconds())}`;
}

/** 跳过没有正文或文件的工作记录，保留消息原顺序和正文里的 Markdown。 */
export function exportEntries(messages: readonly Message[], dir: Directory): Entry[] {
  const entries: Entry[] = [];
  for (const { id, author, parts, attachments, createdAt } of messages) {
    const blocks: string[] = [];
    for (const part of parts) {
      switch (part.kind) {
        case "text":
        case "notice":
          if (part.text.trim()) blocks.push(part.text);
          break;
        case "deliverable":
          blocks.push("附件：" + part.file.name + (part.removed ? "（已删除）" : ""));
          if (part.note) blocks.push(part.note);
          break;
        case "doc":
          blocks.push("文档：" + part.title);
          if (part.summary) blocks.push(part.summary);
          break;
      }
    }
    for (const file of attachments ?? []) blocks.push("附件：" + file.name);
    if (!blocks.length) continue;
    const speaker =
      author.kind === "member"
        ? (dir.members.get(author.id)?.name ?? "已离开的成员")
        : author.kind === "bot"
          ? (dir.bots.get(author.id)?.name ?? "已删除的 Bot")
          : (dir.bots.get(author.botId)?.name ?? "已删除的 Bot") +
            " · 例行任务「" +
            author.name +
            "」";
    entries.push({ id, speaker, time: localTime(createdAt), body: blocks.join("\n\n") });
  }
  return entries;
}

/** 起止时间精确到分钟，含结束分钟，留空的一端不限。 */
export function inRange(entry: Entry, start: string, end: string) {
  const minute = entry.time.slice(0, 16).replace(" ", "T");
  return (!start || minute >= start) && (!end || minute <= end);
}

/** 没有内容时不生成只有标题的文件。 */
export function chatMarkdown(title: string, entries: readonly Entry[]) {
  if (!entries.length) return "";
  return (
    ["# " + title, ...entries.map((e) => `## ${e.speaker} · ${e.time}\n\n${e.body}`)].join("\n\n") +
    "\n"
  );
}
