/**
 * 工具共用的零件：工具的定义 `ToolDef`（四个基本工具和各功能的工具都按它写），截断过长的输出，解析模型给的路径，
 * 同一个工作区的修改排队执行。
 *
 * 这里不依赖 pi：每个工具是名称、说明、参数的 JSON Schema 和一个执行函数，由 `jobs/pi.ts` 包装成 pi 的工具。
 * 执行函数成功时返回给模型的文字，失败时抛错（错误信息就是给模型看的内容）。参数已经由 pi 按 Schema 校验过。
 */
import type { ToolVisibility } from "@minibot/protocol";

/** 工具结果里除了文字还带图片时用它（连接工具可能返回图片）。`data` 是 base64。 */
type ToolOutput = { text: string; images?: { mime: string; data: string }[] };

/**
 * 声明一轮中的执行顺序、异常退出后的重放和共享记录的可见性。
 * `safe` 只用于可安全重复或用同一调用编号领取原结果的操作。`verify` 在核实能力接入前按 `never` 处理。
 */
export type ToolPolicy = {
  execution: "parallel" | "sequential";
  replay: "safe" | "never" | "verify";
  visibility: ToolVisibility;
};

/**
 * 一个工具的定义。`execute` 的参数已按 `parameters` 校验过；返回文字，或者文字加图片。
 * `toolCallId` 是这次工具调用的 id（和事件里的 `tool_start.id` 相同），要把结果和这次调用对上时用（如 `deliver`）。
 */
export type ToolDef = {
  name: string;
  description: string;
  parameters: object;
  /** 未声明时允许并行、不会重放，内置工具的可见性以协议约定为准。 */
  policy?: ToolPolicy;
  execute(
    params: Record<string, unknown>,
    signal?: AbortSignal,
    toolCallId?: string,
  ): Promise<string | ToolOutput>;
};

/** 单次工具输出给模型的上限（字符数）。超出时保留开头和结尾。 */
export const OUTPUT_LIMIT = 30_000;

/**
 * 截断过长的文字，保留开头三分之一和结尾三分之二，中间注明省略了多少。
 * @param limit 结果的大致上限（按字符数计）
 */
export function truncate(text: string, limit = OUTPUT_LIMIT): string {
  if (text.length <= limit) return text;
  const head = Math.floor(limit / 3);
  const tail = limit - head;
  return `${text.slice(0, head)}\n…（省略 ${text.length - limit} 个字符）…\n${text.slice(-tail)}`;
}

// 多个任务可能同时调用同一个 Bot 的写入工具。操作结束后删掉队列。
const fileQueues = new Map<string, Promise<unknown>>();

/** 等相同键上的操作 都结束（成功或失败）后再执行 `work`，结果和 `work` 的一样。 */
export function queued<T>(path: string, work: () => Promise<T>): Promise<T> {
  const run = (fileQueues.get(path) ?? Promise.resolve()).then(work, work);
  const settled = run.catch(() => {});
  fileQueues.set(path, settled);
  void settled.then(() => {
    if (fileQueues.get(path) === settled) fileQueues.delete(path);
  });
  return run;
}
