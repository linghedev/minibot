/** 从对话文字中提取网址，保留查询参数、片段和路径内配对的括号。 */
import { bookmarkBodySchema } from "@minibot/protocol/api";

/** 按出现顺序去重，Markdown 链接优先用显示文字作标题。 */
export function messageLinks(text: string) {
  const links = new Map<string, string>();
  for (const match of text.matchAll(/https?:\/\/[^\s<>"`，。？！；、【】「」“”]+/gi)) {
    let url = match[0].replace(/[.,!?:;’'）\]]+$/u, "");
    let depth = 0;
    for (const char of url) {
      if (char === "(") depth++;
      if (char === ")") depth--;
    }
    while (depth < 0 && url.endsWith(")")) {
      url = url.slice(0, -1);
      depth++;
    }
    if (links.has(url) || !bookmarkBodySchema.shape.url.safeParse(url).success) continue;
    const label = text
      .slice(Math.max(0, match.index - 204), match.index)
      .match(/\[([^\]\n]+)\]\($/u)?.[1];
    links.set(url, label?.trim() || new URL(url).hostname);
  }
  return Array.from(links, ([url, title]) => ({ url, title }));
}
