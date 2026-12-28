/** 中文按相邻两字建索引，英文和数字按整词匹配。录入和查询共用归一化规则。 */
const common = new Set(
  "什么 怎么 如何 是否 可以 请问 一下 这个 哪些 多少 我们 需要 什么时候 the and for how what are can you with this".split(
    " ",
  ),
);

/** 每个词在同一片段里只计一次。 */
export function termsOf(text: string) {
  const terms = new Set<string>();
  for (const [word] of text
    .normalize("NFKC")
    .toLowerCase()
    .matchAll(/\p{Script=Han}+|(?:(?!\p{Script=Han})[\p{L}\p{N}])+/gu)) {
    if (/\p{Script=Han}/u.test(word)) {
      const chars = Array.from(word);
      for (let i = 1; i < chars.length; i++) terms.add(chars[i - 1]! + chars[i]!);
    } else if (word.length > 1) terms.add(word);
  }
  return [...terms].filter((t) => !common.has(t));
}

/** 相邻片段保留 40 个字符的重叠，避免截断跨边界的关键词。 */
export function splitText(text: string) {
  const chars = Array.from(text);
  const chunks = [];
  for (let start = 0; start < chars.length; start += 320) {
    const content = chars
      .slice(start, start + 360)
      .join("")
      .trim();
    if (content) chunks.push({ position: chunks.length + 1, content, terms: termsOf(content) });
    if (start + 360 >= chars.length) break;
  }
  return chunks;
}
