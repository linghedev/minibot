/**
 * 只把成对的组件标签和带引号属性解释为结构。代码围栏、行内代码、普通文本原样留给 Markdown。
 * 不解析 DOM，不允许 HTML 的事件和样式，也不把代入的参数重新作为标签解析。
 */
import { keySchema, nodeSchema, type DocNode } from "#schema/index";

type Frame = { type: string; node: DocNode; slot: string; line: number };
const identifier = /^[A-Za-z][\w-]*/;
const attribute = /^([a-zA-Z][\w:-]*)\s*=\s*(?:"([^"]*)"|'([^']*)')/;
const interactive = new Set([
  "Form",
  "Field",
  "Action",
  "FlowGraph",
  "Chart",
  "Table",
  "Repeat",
  "Tabs",
  "Node",
]);

/** 片段允许多个根。传入文档已有的 ID 能防止自动分配时重名。 */
export function parseSource(source: string, reserved: Iterable<string> = [], template = false) {
  const used = new Set(reserved);
  const roots: string[] = [],
    nodes: Record<string, DocNode> = {};
  const stack: Frame[] = [
    {
      type: "root",
      node: { type: "root", props: {}, slots: { default: roots }, version: 1 },
      slot: "default",
      line: 1,
    },
  ];
  let serial = 0,
    position = 0,
    start = 0,
    line = 1;
  const top = () => stack.at(-1)!;
  function fail(message: string): never {
    throw new Error(`第 ${line} 行，${message}`);
  }
  function add(type: string, props: Record<string, string>, explicit?: string) {
    if (!explicit && interactive.has(type) && !template) fail(`请给 ${type} 指定稳定的 id`);
    let id = explicit;
    if (!id) {
      do {
        id = `auto_${++serial}`;
      } while (used.has(id));
    }
    if (!keySchema.safeParse(id).success || used.has(id)) fail(`节点 ${id} 的 id 重复或无效`);
    if (used.size >= 2000 || stack.length > 32) fail("节点超过 2000 个或嵌套超过 32 层");
    used.add(id);
    const node = nodeSchema.parse({ type, props, slots: {}, version: 1 });
    nodes[id] = node;
    (top().node.slots[top().slot] ??= []).push(id);
    return node;
  }
  function flush() {
    const text = source
      .slice(start, position)
      .replace(/^(?:[ \t]*\r?\n)+/, "")
      .trimEnd();
    if (!text) return;
    const lines = text.split("\n");
    // 只去掉组件内部共有的缩进，保留 Markdown 的子列表和代码块层次。
    const indent =
      stack.length > 1
        ? lines.reduce(
            (min, current) => (current.trim() ? Math.min(min, current.search(/\S/)) : min),
            Infinity,
          )
        : 0;
    add("Markdown", { text: indent ? lines.map((s) => s.slice(indent)).join("\n") : text });
  }
  function skip(count: number) {
    line += source.slice(position, position + count).split("\n").length - 1;
    position += count;
  }
  function skipSpace() {
    while (/\s/.test(source[position] ?? "")) skip(1);
  }
  while (position < source.length) {
    const char = source[position]!;
    if (char === "`" || char === "~") {
      let length = 1;
      while (source[position + length] === char) length++;
      if (char === "`" || length >= 3) {
        const end = source.indexOf(char.repeat(length), position + length);
        if (end !== -1) {
          skip(end - position + length);
          continue;
        }
      }
      skip(length);
      continue;
    }
    if (
      char !== "<" ||
      source[position - 1] === "\\" ||
      !/^<\/?[A-Za-z][\w-]*(?:\s|\/?>)/.test(source.slice(position, position + 110))
    ) {
      if (char === "\n") line++;
      position++;
      continue;
    }
    flush();
    const tagLine = line;
    const closing = source[position + 1] === "/";
    skip(closing ? 2 : 1);
    const name = identifier.exec(source.slice(position))![0];
    skip(name.length);
    skipSpace();
    if (closing) {
      if (source[position] !== ">" || stack.length === 1 || top().type !== name)
        fail(`结束标签 ${name} 与第 ${top().line} 行的 ${top().type} 不匹配`);
      stack.pop();
      skip(1);
      start = position;
      continue;
    }
    const props: Record<string, string> = {};
    while (position < source.length && !["/", ">"].includes(source[position]!)) {
      const pair = attribute.exec(source.slice(position));
      if (!pair) fail(`${name} 的属性值需要引号`);
      const key = pair[1]!;
      if (
        key in props ||
        (/^(style|class|className|dangerouslySetInnerHTML|on[A-Z])/i.test(key) &&
          !key.startsWith("on:"))
      )
        fail(`不允许的属性或重名 ${key}`);
      props[key] = (pair[2] ?? pair[3] ?? "")
        .replaceAll("&quot;", '"')
        .replaceAll("&lt;", "<")
        .replaceAll("&gt;", ">")
        .replaceAll("&amp;", "&");
      skip(pair[0].length);
      skipSpace();
    }
    const closed = source[position] === "/";
    if (closed) skip(1);
    if (source[position] !== ">") fail(`${name} 需要结束符 >`);
    skip(1);
    start = position;
    if (name === "Slot") {
      if (
        !props.name ||
        !keySchema.safeParse(props.name).success ||
        closed ||
        stack.length === 1 ||
        stack.length > 32
      )
        fail("Slot 需要在组件内成对使用并指定 name");
      stack.push({ type: name, line: tagLine, node: top().node, slot: props.name });
      continue;
    }
    const { id, ...attrs } = props;
    const node = add(name, attrs, id);
    if (!closed) stack.push({ type: name, line: tagLine, node, slot: "default" });
  }
  flush();
  if (stack.length > 1) fail(`缺少第 ${top().line} 行 ${top().type} 的结束标签`);
  if (!roots.length) fail("文档没有内容");
  return { nodes, roots };
}
