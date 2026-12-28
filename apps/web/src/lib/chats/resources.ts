/** 从对话正文、附件和成果提取文件与链接。只保留定位和展示需要的内容，避免历史查询长期持有工具记录。 */
import { messageText, type FileRef, type Message } from "@minibot/protocol/api";

type Source = Pick<Message, "id" | "createdAt" | "author"> & { summary: string };

/** 同一网址在不同消息中各有来源，列表用消息和资源共同确定一项。 */
export type ChatResource = { source: Source; name: string } & (
  | { kind: "file"; file: FileRef; removed: boolean }
  | { kind: "link"; url: string }
);

function links(text: string) {
  const found = new Map<string, string>();
  for (const match of text.matchAll(
    /(?:\[([^\]\n]+)\]\()?(https?:\/\/[^\s<>"`，。！？、；：“”‘’（）【】]+)/giu,
  )) {
    const [, label, raw = ""] = match;
    // 第一个没有配对的右括号结束链接，保留百科词条等网址里的成对括号。
    let depth = 0;
    let end = raw.length;
    for (let i = 0; i < end; i++) {
      if (raw[i] === "(") depth++;
      if (raw[i] === ")" && --depth < 0) end = i;
    }
    const url = raw.slice(0, end).replace(/[.,;:!?*~'\]}]+$/u, "");
    if (!URL.canParse(url)) continue;
    if (label || !found.has(url)) found.set(url, label?.trim() || new URL(url).host);
  }
  return found;
}

/** 输入按聊天顺序排列，返回最近分享的内容在前。同一条消息内保留文件顺序并合并重复网址。 */
export function chatResources(messages: readonly Message[]): ChatResource[] {
  const result: ChatResource[] = [];
  for (const message of messages.toReversed()) {
    const { id, author, createdAt } = message;
    const source = {
      id,
      author,
      createdAt,
      summary: messageText(message).slice(0, 180) || "文件已删除",
    };
    const texts: string[] = [];
    for (const file of message.attachments ?? [])
      result.push({ source, kind: "file", file, name: file.name, removed: false });
    for (const part of message.parts) {
      if (part.kind === "deliverable") {
        result.push({
          source,
          kind: "file",
          file: part.file,
          name: part.file.name,
          removed: !!part.removed,
        });
        if (part.note && !part.removed) texts.push(part.note);
      }
      if (part.kind === "text" || part.kind === "notice") texts.push(part.text);
    }
    for (const [url, name] of links(texts.join("\n")))
      result.push({ source, kind: "link", url, name });
  }
  return result;
}

/** 只匹配名称和网址，避免来源摘要里的其他链接干扰筛选。 */
export function filterResources(
  items: readonly ChatResource[],
  kind: "all" | ChatResource["kind"],
  query: string,
) {
  const term = query.trim().toLowerCase();
  return items.filter(
    (item) =>
      (kind === "all" || kind === item.kind) &&
      (item.name.toLowerCase().includes(term) ||
        (item.kind === "link" && item.url.toLowerCase().includes(term))),
  );
}
