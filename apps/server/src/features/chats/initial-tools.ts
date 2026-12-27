/**
 * 从成员本条正文和本次授权清单中选首轮优先提供的 MCP 工具。只影响模型看到的定义，
 * 不替模型调用工具，也不从引用、历史或工具结果里推测成员意图。
 */
import { MCP_TOOL_PREFIX, type JobMcpTool } from "@minibot/protocol";

// 中文取相邻两字，英文取完整单词。重复出现的内容只计一次，避免同一短语反复出现抬高分数。
function keywords(value: string) {
  const terms = new Set<string>();
  for (const [, pair, word] of value
    .toLowerCase()
    .matchAll(/(?=(\p{Script=Han}{2}))|([a-z]{4,})/gu))
    terms.add((pair ?? word)!);
  return terms;
}

/** 点名优先。没有点名时只选一个明显更符合要求的只读工具，其他工具仍可搜索。 */
export function initialMcpTools(text: string | undefined, tools: readonly JobMcpTool[]): string[] {
  if (!text || !tools.length) return [];
  const names = text.match(/[A-Za-z0-9_-]+/g)?.filter((name) => name.startsWith(MCP_TOOL_PREFIX));
  if (names?.length) {
    const available = new Set(tools.map((tool) => tool.name));
    return [...new Set(names.filter((name) => available.has(name)))].slice(0, 3);
  }

  // 长消息可能包含成段资料，不用它猜测用途。只比较每个定义的开头，派发不随整份参数表增长。
  if (text.length > 512) return [];
  const terms = keywords(text);
  if (terms.size < 3) return [];
  let best: JobMcpTool | undefined;
  let first = 0;
  let second = 0;
  for (const tool of tools) {
    const words = keywords(tool.name + " " + tool.description.slice(0, 512));
    let score = 0;
    for (const word of words) if (terms.has(word)) score++;
    if (score > first) {
      second = first;
      first = score;
      best = tool;
    } else second = Math.max(second, score);
  }
  // 写入和未标明只读的工具也参与比较，避免相近的只读工具顶替真正的候选。
  return best?.readOnly && first >= 3 && first - second >= 2 ? [best.name] : [];
}
