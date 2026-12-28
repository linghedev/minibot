/**
 * 把 Bot 回复、团队记忆里的 Markdown 拆成块和行内片段，由 `components/markdown.tsx` 显示。
 * shortcut: 只认标题、段落、列表、代码块、表格、单独一行的图片、加粗、行内代码和 @提及；Bot 开始输出链接、引用、多层嵌套列表时换成 react-markdown。
 * 图片只在单独一行时才算（`![说明](地址)`），夹在文字、列表、表格里的按文字处理；显示哪些地址的图片由显示的一方决定。
 *
 * 列表：列表项下面缩进的行是这一项的续行（中间隔着空行的也算，作为这一项的第二段）；缩进的列表项是这一项下面的一层子列表，
 * 更深的层级都并进这一层，内容不丢，只是不再分层。列表项之间隔着空行时仍是同一个列表，有序列表从第一项的编号开始数。
 * 不缩进的普通文字结束列表（不认 CommonMark 的「懒续行」）。
 */

import { resolveMentions } from "@minibot/protocol/api";

/** 一个块。对话里每个块显示成一个气泡。 */
export type Block =
  | { kind: "heading"; level: number; text: string }
  | { kind: "paragraph"; text: string }
  | { kind: "list"; ordered: boolean; start?: number; items: ListItem[] }
  | { kind: "code"; text: string }
  | { kind: "table"; head: string[]; rows: string[][] }
  | { kind: "image"; alt: string; src: string };

/** 列表的一项。`text` 里续行之间用换行分隔；`sub` 是它下面的一层子列表。 */
export type ListItem = { text: string; sub?: { ordered: boolean; items: string[] } };

/** 一个行内片段。`mention` 不含 `@`。 */
export type Inline =
  | { kind: "text"; text: string }
  | { kind: "bold"; text: string }
  | { kind: "code"; text: string }
  | { kind: "mention"; name: string };

const HEADING = /^(#{1,6})\s+/;
const LIST_ITEM = /^\s*(?:[-*]|(\d+)\.)\s+(.*)$/;
// 地址里不能有空白和括号：带标题的写法（`![a](b "t")`）和地址里有括号的，都按文字处理。
const IMAGE_LINE = /^\s*!\[([^\]\n]*)\]\(\s*([^()\s]+)\s*\)\s*$/;
const TABLE_RULE = /^\s*\|?\s*:?-{3,}/;
const cells = (line: string) =>
  line
    .trim()
    .replace(/^\||\|$/g, "")
    .split("|")
    .map((cell) => cell.trim());

// 行首的缩进宽度，制表符算 4 个空格。
const indentOf = (line: string) => /^[ \t]*/.exec(line)![0].replaceAll("\t", "    ").length;

// 把一行续行接在最近的一项后面：有子列表时是子列表的最后一项。`gap` 是中间隔着空行（新的一段）。
function append(item: ListItem, text: string, gap: boolean) {
  const sep = gap ? "\n\n" : "\n";
  const sub = item.sub?.items;
  if (sub) sub[sub.length - 1] += sep + text;
  else item.text += sep + text;
}

// 从第 `start` 行（一个列表项）开始读一个列表，返回这个块和它之后的第一行。
function parseList(lines: string[], start: number): { block: Block; next: number } {
  const first = LIST_ITEM.exec(lines[start]!)!;
  const ordered = Boolean(first[1]);
  const base = indentOf(lines[start]!);
  const items: ListItem[] = [];
  // 比第一项多缩进 2 个以上才算下一层，少于这个的缩进差别当作写得不齐。
  const deeper = (line: string) => indentOf(line) >= base + 2;
  let i = start;
  while (i < lines.length) {
    const line = lines[i]!;
    const last = items.at(-1);
    if (!line.trim()) {
      let j = i;
      while (j < lines.length && !lines[j]!.trim()) j++;
      const after = lines[j];
      const m = after === undefined ? null : LIST_ITEM.exec(after);
      // 空行之后接着同一层、同一种的列表项，或者缩进的内容，列表还没完；否则到这里结束。
      if (after !== undefined && m && !deeper(after) && Boolean(m[1]) === ordered) i = j;
      else if (after !== undefined && last && deeper(after) && !m) {
        append(last, after.trim(), true);
        i = j + 1;
      } else if (after !== undefined && last && deeper(after)) i = j;
      else break;
      continue;
    }
    const m = LIST_ITEM.exec(line);
    if (m && !deeper(line)) {
      // 从「- 」换成「1. 」时开始新的列表。
      if (Boolean(m[1]) !== ordered) break;
      items.push({ text: m[2]! });
    } else if (m && last) {
      last.sub ??= { ordered: Boolean(m[1]), items: [] };
      last.sub.items.push(m[2]!);
    } else if (last && deeper(line)) append(last, line.trim(), false);
    else break;
    i++;
  }
  const number = Number(first[1]);
  const numbering = ordered && number !== 1 ? { start: number } : {};
  return { block: { kind: "list", ordered, ...numbering, items }, next: i };
}

/** 按行拆成块。空行分隔段落；代码块里的内容原样保留，不再解析。 */
export function parseBlocks(source: string): Block[] {
  const lines = source.replace(/\r\n/g, "\n").split("\n");
  const blocks: Block[] = [];
  let i = 0;
  while (i < lines.length) {
    const line = lines[i]!;
    const heading = HEADING.exec(line);
    if (!line.trim()) {
      i++;
    } else if (line.startsWith("```")) {
      const body: string[] = [];
      for (i++; i < lines.length && !lines[i]!.startsWith("```"); i++) body.push(lines[i]!);
      i++; // 跳过结尾的 ```；没有结尾时一直读到最后（流式输出写到一半时就是这样）
      blocks.push({ kind: "code", text: body.join("\n") });
    } else if (heading) {
      blocks.push({
        kind: "heading",
        level: heading[1]!.length,
        text: line.slice(heading[0].length),
      });
      i++;
    } else if (line.trimStart().startsWith("|") && TABLE_RULE.test(lines[i + 1] ?? "")) {
      const head = cells(line);
      const rows: string[][] = [];
      for (i += 2; i < lines.length && lines[i]!.trimStart().startsWith("|"); i++)
        rows.push(cells(lines[i]!));
      blocks.push({ kind: "table", head, rows });
    } else if (LIST_ITEM.test(line)) {
      const { block, next } = parseList(lines, i);
      blocks.push(block);
      i = next;
    } else if (IMAGE_LINE.test(line)) {
      const [, alt, src] = IMAGE_LINE.exec(line)!;
      blocks.push({ kind: "image", alt: alt!.trim(), src: src! });
      i++;
    } else {
      const body: string[] = [];
      for (
        ;
        i < lines.length &&
        lines[i]!.trim() &&
        !HEADING.test(lines[i]!) &&
        !LIST_ITEM.test(lines[i]!) &&
        !IMAGE_LINE.test(lines[i]!) &&
        !lines[i]!.startsWith("```");
        i++
      )
        body.push(lines[i]!);
      blocks.push({ kind: "paragraph", text: body.join("\n") });
    }
  }
  return blocks;
}

// @ 前面是字母或数字时不算提及，避免把邮箱地址当成提及。
// 加粗里可以有单个的 `*`（例如 cron 表达式 `* * * * *`）；`**` 紧挨着空白的不算开头或结尾。
const INLINE = /`([^`]+)`|\*\*(?!\s)(.+?)(?<!\s)\*\*|@/g;
const NAME = /^[^\s@，。、,:：；;!?！？()（）「」"'`]+/;

/** 拆出加粗、行内代码和提及。提供实际称呼时按协议识别带空格和同名后缀的名称。 */
export function parseInline(text: string, names?: ReadonlySet<string>): Inline[] {
  const known = new Map<number, string>();
  if (names?.size && text.includes("@")) {
    const labels = [...names].map((name) => ({ id: name, name }));
    for (const { start, end } of resolveMentions(text, labels, []))
      known.set(start, text.slice(start + 1, end));
  }
  const out: Inline[] = [];
  let last = 0;
  for (const m of text.matchAll(INLINE)) {
    if (m.index < last) continue;
    let name: string | undefined;
    if (m[0] === "@") {
      name = names
        ? known.get(m.index)
        : /[\w.%+-]/.test(text[m.index - 1] ?? "")
          ? undefined
          : NAME.exec(text.slice(m.index + 1))?.[0];
      if (!name) continue;
    }
    if (m.index > last) out.push({ kind: "text", text: text.slice(last, m.index) });
    if (m[1] !== undefined) out.push({ kind: "code", text: m[1] });
    else if (m[2] !== undefined) out.push({ kind: "bold", text: m[2] });
    else out.push({ kind: "mention", name: name! });
    last = m.index + m[0].length + (name?.length ?? 0);
  }
  if (last < text.length) out.push({ kind: "text", text: text.slice(last) });
  return out;
}
