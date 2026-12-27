/**
 * 会话存盘与上下文压缩。每个会话一个文件 `bots/<botId>/sessions/<sessionId>.jsonl`（`sessionId` 由 server 在 `job` 里给），
 * 供模型续接对话。公开工具的大结果在这里保存回读编号，成员查看的完整工作记录由 server 另存。
 *
 * 文件里每行一条记录：`{ type: "message", message, source? }` 是一条消息。source 标出它来自哪个任务的哪条 Durable 记录；
 * `{ type: "extension", customType, data }` 供扩展在下次任务时恢复状态，不作为消息发给模型；
 * `{ type: "compaction", summary, firstKept }` 表示从这里起，第 `firstKept` 行（从 0 数）之前的消息由 `summary` 代替。
 * 压缩保留已脱敏的原文，读回时只取最后一次压缩的摘要和它保留的消息。需要续用私有工具内容时从原任务检查点恢复。
 *
 * 成员附件和公开工具返回的图片以原图保存。读回时只留最近的 `KEPT_IMAGES` 张，更早的换成一行说明：
 * 每次请求模型都要把上下文里的图片再发一遍，留着全部的话，一张截图在之后的每一轮里都要付一次钱，直到被压缩掉。
 * 同一次任务里新加的图片不受影响（它们在内存里，不经过这里）。
 */
import { appendFile, mkdir, mkdtemp, readFile, rename, rm, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import {
  toolSummaryArgs,
  toolVisibility,
  usesDeviceCopy,
  type ToolVisibility,
} from "@minibot/protocol";
import { removeExpiredResults, resultStore, type ResultStore } from "#tools/results.ts";
import { botDir } from "#machine/home.ts";

/** 会话里的一条消息。完整结构由 Pi 定义，按角色提取需要保留的字段。 */
export type Msg = { role: string };

type ExtensionEntry = { customType: string; data: unknown };

/** 一个打开的会话文件。 */
export type Session = {
  /** 独立的会话原文存储，摘要不会使编号失效。 */
  results?: ResultStore;
  /** 读回的消息：有压缩时第一条是摘要。直接作为新任务的上下文。 */
  messages: Msg[];
  /** 保留的扩展记录，数据的格式和有效期由对应扩展检查。 */
  extensions: ExtensionEntry[];
  /** 追加一条扩展记录，和消息共用同一套行号。 */
  appendExtension(entry: ExtensionEntry): Promise<void>;
  /** 读回的摘要，就是 `messages` 的第一条；没有压缩过时没有。下一次压缩在它上面更新。 */
  summary?: Msg;
  /** 已写进日志的 Durable 消息，包括后来被摘要覆盖的消息。 */
  recorded?: ReadonlySet<string>;
  /** 仍在上下文中的 Durable 消息，供恢复原任务时与检查点对上。 */
  sources?: ReadonlyMap<string, Msg>;
  /** 按调用顺序写入已投影的消息。source 用于恢复时去重。 */
  append(message: Msg, source?: string): Promise<void>;
  /**
   * 记录一次压缩。
   * @param firstKept 保留的第一条消息，必须是读回的或 `append` 过的那个对象；到现在为止的消息一条都不保留时不传
   * @param room 供新摘要使用的 token 数，放不下时不写压缩记录，返回空值
   * @returns 代替被压缩部分的摘要消息
   */
  compact(summary: string, firstKept: Msg | undefined, room?: number): Promise<Msg | undefined>;
};

/** 按会话顺序投影工具消息。保留调用与结果的配对，也保护后续回复的思考内容。 */
export function toolHistory(visibility: (name: string) => ToolVisibility = toolVisibility) {
  let restricted = false;
  const copies = new Set<string>();
  return (message: Msg): Msg => {
    if (message.role === "toolResult") {
      const { toolName, toolCallId, isError, timestamp } = message as Msg & {
        toolName?: unknown;
        toolCallId?: unknown;
        isError?: unknown;
        timestamp?: unknown;
      };
      const copy = typeof toolCallId === "string" && copies.delete(toolCallId);
      if (typeof toolName !== "string" || (!copy && visibility(toolName) === "public"))
        return message;
      restricted = true;
      const saved = {
        role: "toolResult",
        toolName,
        toolCallId,
        timestamp,
        isError,
        content: [{ type: "text", text: isError ? "工具步骤失败" : "工具步骤已结束" }],
      };
      return saved;
    }
    if (message.role !== "assistant") return message;
    const assistant = message as Msg & { content?: unknown; diagnostics?: unknown };
    if (!Array.isArray(assistant.content)) return message;
    const blocks = assistant.content as {
      type: string;
      name?: string;
      id?: string;
      arguments?: unknown;
    }[];
    let changed = false;
    const projected = blocks.map((block) => {
      if (block?.type !== "toolCall" || typeof block.name !== "string") return block;
      const copy = usesDeviceCopy(block.name, block.arguments);
      if (copy && block.id) copies.add(block.id);
      const allowed = copy ? "private" : visibility(block.name);
      if (allowed === "public") return block;
      restricted = changed = true;
      const summary =
        allowed === "summary" ? toolSummaryArgs(block.name, block.arguments) : undefined;
      return { type: "toolCall", id: block.id, name: block.name, arguments: summary ?? {} };
    });
    const visible = restricted
      ? projected.filter((block) => block?.type !== "thinking")
      : projected;
    if (!changed && visible.length === blocks.length && !(restricted && assistant.diagnostics))
      return message;
    const shared = { ...assistant, content: visible };
    delete shared.diagnostics;
    return shared;
  };
}

/** 读回会话时留下的最近几张图片，见文件开头。 */
export const KEPT_IMAGES = 4;

/** 更早的图片换成的说明。 */
export const DROPPED_IMAGE_TEXT =
  "（这里原来有一张图片，之前已经看过；较早的图片不再随上下文发给你）";

// 从后往前数，第 `KEPT_IMAGES` 张之前的图片换成一行说明。返回新的消息对象，不改原来的（原来的对象用来记行号）。
function dropOldImages(messages: Msg[]): Msg[] {
  let seen = 0;
  const out = [...messages];
  for (let i = out.length - 1; i >= 0; i--) {
    const content = (out[i] as { content?: unknown }).content;
    if (!Array.isArray(content)) continue;
    let changed = false;
    const next = (content as { type?: unknown }[])
      .toReversed()
      .map((block) => {
        if (block?.type !== "image") return block;
        seen += 1;
        if (seen <= KEPT_IMAGES) return block;
        changed = true;
        return { type: "text", text: DROPPED_IMAGE_TEXT };
      })
      .toReversed();
    if (changed) out[i] = { ...out[i], content: next } as Msg;
  }
  return out;
}

// 把摘要包装成一条用户消息，放在保留的消息前面。
function summaryMessage(summary: string, file: string): Msg {
  const content = `（以下是这段对话里较早内容的摘要。原文在 ${file}，每行一条 JSON；工具原文用 read_result 按编号检索，消息用 session_search 查，必要时用 read 分行读这份日志）\n\n${summary}`;
  return { role: "user", content, timestamp: Date.now() } as Msg;
}

/**
 * 打开会话文件并读回上下文。文件不存在时是空会话。写坏的行（进程在写入时退出）跳过。
 * 调用方先用 `isSafeId` 检查过两个 id。
 */
export async function openSession(botId: string, sessionId: string): Promise<Session> {
  const file = join(botDir(botId), "sessions", `${sessionId}.jsonl`);
  const resultsRoot = join(botDir(botId), "results");
  void removeExpiredResults(resultsRoot).catch((error: unknown) => {
    console.warn("runner: 清理过期的工具结果失败", error);
  });
  const text = await readFile(file, "utf8").catch((error: NodeJS.ErrnoException) => {
    if (error.code !== "ENOENT") throw error;
    return "";
  });
  const rows = text.split("\n").filter(Boolean);
  // 每条消息对象对应的行号，压缩时用来写 firstKept。
  const lineOf = new WeakMap<Msg, number>();
  const recorded = new Set<string>();
  const loaded: [number, Msg, string | undefined][] = [];
  const extensions: [number, ExtensionEntry][] = [];
  let last: { summary: string; firstKept: number } | undefined;
  const project = toolHistory();
  let migrated = false;
  let repaired = false;
  rows.forEach((row, i) => {
    let record;
    try {
      record = JSON.parse(row);
    } catch {
      // 保留行号，避免让已有摘要的保留位置偏移。
      rows[i] = "{}";
      repaired = true;
      return;
    }
    if (record?.type === "message" && typeof record.message?.role === "string") {
      const source = typeof record.source === "string" ? record.source : undefined;
      if (source !== undefined) recorded.add(source);
      const message = project(record.message as Msg);
      if (
        message !== record.message &&
        JSON.stringify(message) !== JSON.stringify(record.message)
      ) {
        rows[i] = JSON.stringify({ type: "message", message, source });
        migrated = true;
      }
      loaded.push([i, message, source]);
    }
    if (record?.type === "extension" && typeof record.customType === "string")
      extensions.push([i, { customType: record.customType, data: record.data }]);
    if (
      record?.type === "compaction" &&
      typeof record.summary === "string" &&
      Number.isSafeInteger(record.firstKept)
    ) {
      // 旧版会把含设备副本的摘要也标成已脱敏。自首次改写起，后续摘要都可能转述原始内容。
      if (migrated) rows[i] = "{}";
      else last = { summary: record.summary, firstKept: record.firstKept };
    }
  });
  if (migrated || repaired) {
    const temporary = await mkdtemp(join(dirname(file), ".redact-"));
    try {
      const next = join(temporary, "session.jsonl");
      await writeFile(next, rows.join("\n") + "\n", { mode: 0o600 });
      await rename(next, file);
    } finally {
      await rm(temporary, { recursive: true, force: true });
    }
  }
  const firstKept = last?.firstKept ?? 0;
  const visibleRows = loaded.filter(([i]) => i >= firstKept);
  const messages = visibleRows.map(([i, message]) => (lineOf.set(message, i), message));
  const summarized = last && summaryMessage(last.summary, file);
  if (summarized) messages.unshift(summarized);
  const sent = dropOldImages(messages);
  const sources = new Map<string, Msg>();
  // 换过图片的消息是新对象，也要记上行号：压缩时可能以它为保留的第一条。
  sent.forEach((message, i) => {
    const line = lineOf.get(messages[i]!);
    if (line !== undefined) lineOf.set(message, line);
  });
  visibleRows.forEach(([, , source], i) => {
    if (source !== undefined) sources.set(source, sent[i + Number(!!summarized)]!);
  });

  let lines = rows.length;
  // 写入排成一条链，保证行号和文件里的实际顺序一致。
  // 进程退出可能留下没有换行的半条记录。下次写入先把它隔开，免得下一条也无法解析。
  let queue = mkdir(dirname(file), { recursive: true }).then(async () => {
    if (!migrated && !repaired && text && !text.endsWith("\n")) await appendFile(file, "\n");
  });
  const write = (record: Record<string, unknown>) => {
    queue = queue.then(() => appendFile(file, `${JSON.stringify(record)}\n`));
    return queue;
  };
  return {
    results: resultStore(join(resultsRoot, sessionId)),
    messages: sent,
    recorded,
    sources,
    extensions: extensions.filter(([i]) => i >= firstKept).map(([, entry]) => entry),
    appendExtension(entry) {
      lines++;
      return write({ type: "extension", ...entry });
    },
    ...(summarized && { summary: summarized }),
    append(message, source) {
      if (source !== undefined) recorded.add(source);
      lineOf.set(message, lines++);
      return write({ type: "message", message: project(message), source });
    },
    async compact(newSummary, kept, room) {
      const preview = summaryMessage(newSummary, file);
      if (room !== undefined && contextTokens([preview]) > room) return;
      const line = (kept && lineOf.get(kept)) ?? lines;
      lines++;
      await write({ type: "compaction", summary: newSummary, firstKept: line, projected: true });
      return preview;
    },
  };
}

// 一张图片按这么多 token 算。各家按分辨率计费，一般在一两千以内；按 base64 的长度算会大出上千倍，一张截图就触发压缩。
const IMAGE_TOKENS = 1600;

// 到模型上下文长度的这个比例，或者到这么多 token 就压缩，先到的为准。只按比例的话，上下文 100 万的模型要到 75 万才压缩：
// 成员隔一阵才说一句，模型服务的缓存多半已经失效，每次都要按原价重发全部历史。
const COMPACT_SHARE = 0.75;
const COMPACT_TOKENS = 200_000;
// 压缩后保留多少最近的原文，同样取小的。
const KEEP_SHARE = 0.3;
const KEEP_TOKENS = 40_000;
// 为了不拆开最后一轮工具调用，保留的部分可以超出上面的数，但不超过上下文长度的这个比例。
const KEEP_SHARE_MAX = 0.5;

/** 估算一段文字占用的 token：字节数除以 4，中文和英文都只是大概。 */
export const textTokens = (text: string): number => Buffer.byteLength(text) / 4;

/** 估算消息占用的 token：按 JSON 算；图片（D7 的附件、MCP 工具结果里的）每张按 `IMAGE_TOKENS` 算。 */
function estimate(m: Msg, imageCost?: (tokens: number) => void): number {
  let images = 0;
  const json = JSON.stringify(m, (_key, value: unknown) => {
    if (
      typeof value === "object" &&
      value !== null &&
      (value as { type?: unknown }).type === "image"
    ) {
      images += 1;
      return undefined;
    }
    return value;
  });
  imageCost?.(images * IMAGE_TOKENS);
  return textTokens(json) + images * IMAGE_TOKENS;
}

/** 按请求拆分系统提示、声明、历史、工具结果和图片。图片从所在项扣除，不重复计数。 */
export function contextParts(messages: readonly Msg[]) {
  const parts = { system: 0, tools: 0, history: 0, results: 0, images: 0 };
  for (const m of messages) {
    const key = m.role === "system" ? "system" : m.role === "toolResult" ? "results" : "history";
    if (key === "system" && "toolsAdded" in m && Array.isArray(m.toolsAdded)) {
      parts.tools += textTokens(JSON.stringify(m.toolsAdded));
      parts.system += textTokens(JSON.stringify({ ...m, toolsAdded: undefined }));
    } else {
      let images = 0;
      const total = estimate(m, (tokens) => {
        images = tokens;
      });
      parts.images += images;
      parts[key] += total - images;
    }
  }
  for (const key of Object.keys(parts) as (keyof typeof parts)[])
    parts[key] = Math.ceil(parts[key]);
  return parts;
}

/** 估算一组消息一共占用的 token，不含工具的定义。 */
export const contextTokens = (messages: Msg[]): number =>
  messages.reduce((sum, m) => sum + estimate(m), 0);

/**
 * 判断要不要压缩、从哪里切。估算超过上下文长度的 75% 或 20 万 token（取小的）时压缩，保留最近的约 30% 或 4 万 token（取小的）。
 * 最后一条消息总是保留。切点不落在工具结果上：往前挪到发起这批调用的那条回复，让调用和结果留在一起；
 * 一批结果超过保留预算时改为往后挪。还没有交给模型的最后一批优先保留，为摘要留出四分之一。
 * @param messages 要发给模型的消息，第一条可以是系统消息（不参与压缩）
 * @returns 保留部分的起点下标，等于消息条数时表示一条都不保留；不需要压缩时返回 `undefined`。`messages[起始..返回值)` 是要总结的部分
 */
export function planCompaction(messages: Msg[], contextWindow: number): number | undefined {
  const sizes = messages.map((m) => estimate(m));
  const total = sizes.reduce((a, b) => a + b, 0);
  if (total <= Math.min(contextWindow * COMPACT_SHARE, COMPACT_TOKENS)) return undefined;
  const start = messages[0]?.role === "system" ? 1 : 0;
  const budget = Math.min(contextWindow * KEEP_SHARE, KEEP_TOKENS);
  let cut = messages.length - 1;
  let kept = sizes[cut] ?? 0;
  while (cut > start && kept + sizes[cut - 1]! <= budget) kept += sizes[--cut]!;
  let after = cut;
  while (messages[after]?.role === "toolResult") after++;
  while (cut > start && messages[cut]?.role === "toolResult") kept += sizes[--cut]!;
  const latest = after === messages.length;
  if (kept > contextWindow * (latest ? COMPACT_SHARE : KEEP_SHARE_MAX)) cut = after;
  return cut > start ? cut : undefined;
}
