/** 只摘录消息正文和资料说明。结论与待办按句筛选，留给发布人复核。 */
import type { Handoff, Message, PublishHandoff } from "@minibot/protocol/api";
import { fileUrl } from "#lib/files/files.ts";
import { paths } from "#lib/paths.ts";

/** 对话用频道编号取消息，单聊的页面链接用 Bot 编号。 */
export type Material = {
  source: PublishHandoff["sources"][number];
  chatId?: string;
  bot?: string | undefined;
  member?: string | undefined;
  note?: string | undefined;
  messages?: Message[];
};

const decision =
  /定稿|决定|已确认|确定采用|结论|敲定|达成一致|最终采用|已定|决议|\b(decided|approved|agreed)\b/i;
const task =
  /待办|下一步|进行中|需要|跟进|尚未|计划|待确认|\[ \]|\b(todo|next steps?|in progress)\b/i;
const distinct = (lines: string[]) => [...new Set(lines.filter(Boolean))].join("\n");

/** 只保留每个对话的背景和最近的明确条目，多个来源分别署名。 */
export function draftFrom(
  items: Material[],
  members: Map<string, string>,
  bots: Map<string, string>,
): PublishHandoff {
  const sources = items.map((item) => item.source);
  const linked = new Set(sources.map(sourceUrl));
  const background: string[] = [],
    tasks: string[] = [],
    decisions: string[] = [],
    people: string[] = [],
    resources: string[] = [];
  for (const { source, bot, member, note, messages = [] } of items) {
    const lines: string[] = [];
    if (member) people.push("成员 · " + member);
    if (bot) people.push("Bot · " + bot);
    if (source.kind === "file" || source.kind === "doc")
      resources.push(source.name + (note ? "：" + note : ""));
    for (const { author, parts } of messages) {
      const name =
        author.kind === "member"
          ? members.get(author.id)
          : bots.get(author.kind === "routine" ? author.botId : author.id);
      if (name) people.push((author.kind === "member" ? "成员 · " : "Bot · ") + name);
      for (const part of parts) {
        if (part.kind === "doc" || (part.kind === "deliverable" && !part.removed)) {
          const link: Material["source"] =
            part.kind === "doc"
              ? { kind: "doc", id: part.docId, name: part.title }
              : { kind: "file", id: part.file.id, name: part.file.name };
          if (!linked.has(sourceUrl(link)) && sources.length < 100) {
            linked.add(sourceUrl(link));
            sources.push(link);
            const summary = part.kind === "doc" ? part.summary : part.note;
            resources.push(link.name + (summary ? "：" + summary : ""));
          }
        }
        if (part.kind !== "text") continue;
        for (const raw of part.text.split(/\n|(?<=[。！？])/u)) {
          const line = raw.trim();
          if (line) lines.push(line.length > 300 ? line.slice(0, 300) + "…" : line);
        }
      }
    }
    const prefix = items.length > 1 ? source.name + "：" : "";
    const intro =
      lines.find((line) => /目标|背景|我们要|旨在|负责|项目是/.test(line)) ??
      lines.find((line) => !task.test(line) && !decision.test(line)) ??
      lines[0];
    if (intro) background.push(prefix + intro);
    for (const entry of lines
      .filter((line) => decision.test(line) && !/[?？]|尚未|未决定|待确认|还没/.test(line))
      .slice(-6))
      decisions.push(prefix + entry);
    for (const entry of lines
      .filter((line) => task.test(line) && !/已完成|\[x\]|无需/i.test(line))
      .slice(-6))
      tasks.push(prefix + entry);
  }
  return {
    title: (items[0]?.source.name ?? "") + "交接包",
    background: distinct(background) || items.find((item) => item.note)?.note || "",
    decisions: distinct(decisions),
    tasks: distinct(tasks),
    resources: distinct(resources),
    people: distinct(people),
    sources,
  };
}

/** 阅读和导出沿用同一套标题。 */
export const sections = [
  ["background", "这件事在做什么"],
  ["decisions", "已定结论"],
  ["tasks", "进行中的待办"],
  ["resources", "关键文档和成果"],
  ["people", "相关的人和 Bot"],
] as const;

/** 来源只允许站内的四种地址。 */
export function sourceUrl({ kind, id }: Material["source"]) {
  return kind === "file" ? fileUrl(id) : paths("")[kind](id);
}

/** 导出指定版本，用绝对地址让成员从本地文件返回团队站点。 */
export function markdown(pack: Handoff, origin: string) {
  const links = pack.sources.map(
    (source) =>
      "- [" +
      source.name.replace(/[\\[\]]/g, "\\$&").replace(/\s+/g, " ") +
      "](" +
      origin +
      sourceUrl(source) +
      ")",
  );
  return (
    [
      "# " + pack.title,
      "第 " + pack.version + " 版 · " + pack.publisher,
      ...sections.map(([key, label]) => "## " + label + "\n\n" + (pack[key] || "暂无")),
      "## 来源\n\n" + links.join("\n"),
    ].join("\n\n") + "\n"
  );
}

/** 追加资料时保留手写文字、标题与版本号。同一链接只留一份。 */
export function extendDraft(original: PublishHandoff, addition: PublishHandoff) {
  const result = { ...original, sources: [...original.sources] };
  for (const [key] of sections) {
    const existing = new Set(original[key].split("\n"));
    const extra = addition[key].split("\n").filter((line) => line && !existing.has(line));
    if (extra.length) result[key] = [original[key], ...extra].filter(Boolean).join("\n");
  }
  for (const source of addition.sources) {
    if (!result.sources.some((item) => sourceUrl(item) === sourceUrl(source)))
      result.sources.push(source);
  }
  return result;
}
