/**
 * 把一条回复里连续的工具调用归成一段工作记录（DESIGN.md「工作记录」），并算出这一段收起时的那句摘要。
 * 不含界面，由 `components/chat/work-log.tsx` 显示。显示成事件行或成果卡片的工具调用不算作工作记录的一步，判断也放在这里，
 * 规则和 `components/chat/part-kinds.tsx` 里 `tool` 那一行一致。
 */
import type { Part } from "@minibot/protocol/api";
import { connectionEventText, hidesToolLine, toolArgs } from "#lib/connections/connections.ts";
import { routineEventText } from "#lib/routines/routines.ts";
import { skillEventText } from "#lib/skills/skills.ts";

/** 一次工具调用。 */
export type ToolPart = Extract<Part, { kind: "tool" }>;

/**
 * 这一段是不是工作记录里的一步。显示成事件行（例行任务、技能、连接、团队记忆的改动）、
 * 换成成果卡片（成功的 `deliver`）或者不显示（`request_secret`）的工具调用不是。
 * @param parts 这条消息的全部段落，用来判断 `deliver` 有没有对应的成果
 */
function isWorkStep(part: Part, parts: readonly Part[]): part is ToolPart {
  if (part.kind !== "tool" || hidesToolLine(part)) return false;
  if (
    part.tool === "deliver" &&
    part.state === "ok" &&
    parts.some((p) => p.kind === "deliverable" && p.toolCallId === part.id)
  )
    return false;
  if (
    part.tool === "team_memory" &&
    part.state === "ok" &&
    (part.target === "append" || part.target === "replace")
  )
    return false;
  return !connectionEventText(part) && !routineEventText(part) && !skillEventText(part);
}

/** 排好的一段：普通的段落（`index` 是它在传入数组里的下标），或者连续几步合成的一段工作记录。 */
export type Segment =
  | { kind: "part"; part: Part; index: number }
  | { kind: "work"; key: string; steps: ToolPart[] };

/**
 * 把连续的工作步骤合成一段工作记录，其余段落原样保留，顺序不变。
 * @param parts 要显示的段落
 * @param all 这条消息的全部段落，默认就是 `parts`；调用方滤掉了一些段落时传原来的
 */
export function segmentParts(parts: readonly Part[], all: readonly Part[] = parts): Segment[] {
  const out: Segment[] = [];
  parts.forEach((part, index) => {
    if (!isWorkStep(part, all)) {
      out.push({ kind: "part", part, index });
      return;
    }
    const last = out.at(-1);
    if (last?.kind === "work") last.steps.push(part);
    else out.push({ kind: "work", key: `work-${part.id}`, steps: [part] });
  });
  return out;
}

/** 摘要把几段用中文顿号连起来，最后一段前面写「和」。 */
function joinClauses(clauses: readonly string[]): string {
  if (clauses.length <= 1) return clauses[0] ?? "";
  return `${clauses.slice(0, -1).join("、")}和${clauses.at(-1)}`;
}

/**
 * 工作记录收起时的摘要。
 * @returns `text`：按类型统计的一句话，如「已运行 3 条命令和已修改 1 个文件」；`leading`：摘要前图标对应的工具名，
 *   取最靠前的有内容的一类的第一步（改了文件 > 运行了命令 > 读取了文件 > 其他工具）；`failed`：失败的步数；
 *   `running`：还有没出结果的步骤
 */
export function workSummary(steps: readonly ToolPart[]): {
  text: string;
  leading: string;
  failed: number;
  running: boolean;
} {
  let commands = 0;
  let others = 0;
  const read = new Set<string>();
  const changed = new Set<string>();
  let editTool: string | undefined;
  let readTool: string | undefined;
  let otherTool: string | undefined;
  for (const s of steps) {
    if (s.tool === "bash") commands++;
    else if (s.tool === "read") {
      read.add(s.target);
      readTool ??= s.tool;
    } else if (s.tool === "write" || s.tool === "edit") {
      changed.add(s.target);
      editTool ??= s.tool;
    } else {
      others++;
      otherTool ??= s.tool;
    }
  }
  const text = joinClauses(
    [
      commands && `已运行 ${commands} 条命令`,
      read.size && `已读取 ${read.size} 个文件`,
      changed.size && `已修改 ${changed.size} 个文件`,
      others && `已调用 ${others} 次工具`,
    ].filter((clause): clause is string => Boolean(clause)),
  );
  return {
    // 有步骤还没成功时只说做了几步，不能把写入失败的文件算成已修改。
    text: steps.every((step) => step.state === "ok") ? text : `工作记录 · ${steps.length} 步`,
    leading: editTool ?? (commands ? "bash" : (readTool ?? otherTool ?? steps[0]?.tool ?? "bash")),
    failed: steps.filter((s) => s.state === "error").length,
    running: steps.some((s) => s.state === "running"),
  };
}

// 收起时写成一句中文动作，展开后仍显示工具名和参数。
const TOOL_ACTIONS: Record<string, { done: string; doing: string; failed: string }> = {
  read: { done: "已读取", doing: "正在读取", failed: "读取" },
  write: { done: "已写入", doing: "正在写入", failed: "写入" },
  edit: { done: "已编辑", doing: "正在编辑", failed: "编辑" },
  deliver: { done: "已交付", doing: "正在交付", failed: "交付" },
  web_search: { done: "已搜索", doing: "正在搜索", failed: "搜索" },
  fetch_content: { done: "已抓取网页", doing: "正在抓取网页", failed: "抓取网页" },
  get_search_content: { done: "已读取搜索结果", doing: "正在读取搜索结果", failed: "读取搜索结果" },
  source_check: { done: "已核查", doing: "正在核查", failed: "核查" },
};

/**
 * 一步在列表里的那行字和展开后的完整内容。
 * @returns `label`：一行里显示的，超长由界面省略；`full`：展开后放在输出上面的完整命令或参数，连接工具没有参数时是空字符串
 */
export function stepText(part: ToolPart): { label: string; full: string } {
  if (part.tool.startsWith("pi__")) {
    const name = part.tool.slice(4);
    return { label: `Pi · ${name}`, full: name };
  }
  if (part.mcp) {
    const args = toolArgs(part.target);
    return {
      label: `${part.mcp.connection} · ${part.mcp.tool} ${args.short}`.trim(),
      full: args.full,
    };
  }
  const full = part.tool === "bash" ? part.target : `${part.tool} ${part.target}`.trim();
  const action = TOOL_ACTIONS[part.tool];
  if (action) {
    const label =
      part.state === "running"
        ? `${action.doing} ${part.target}`
        : part.state === "error"
          ? `${action.failed} ${part.target} 失败`
          : `${action.done} ${part.target}`;
    return { label, full };
  }
  return { label: full, full };
}
