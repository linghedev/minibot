/**
 * 会话存盘与上下文压缩。每个会话一个文件 `bots/<botId>/sessions/<sessionId>.jsonl`（`sessionId` 由 server 在 `job` 里给），
 * 同时就是这个 Bot 的完整工作日志。
 *
 * 文件里每行一条记录：`{ type: "message", message, source? }` 是一条消息。source 标出它来自哪个任务的哪条 Durable 记录；
 * `{ type: "extension", customType, data }` 供扩展在下次任务时恢复状态，不作为消息发给模型；
 * `{ type: "compaction", summary, firstKept }` 表示从这里起，第 `firstKept` 行（从 0 数）之前的消息由 `summary` 代替。
 * 压缩不删除原文，读回时只取最后一次压缩的摘要和它保留的消息。消息内容是 pi 的格式，这里只读 `role` 和 `content` 字段。
 *
 * 图片（D7 的附件、连接返回的）在会话文件里存的是原图。读回时只留最近的 `KEPT_IMAGES` 张，更早的换成一行说明：
 * 每次请求模型都要把上下文里的图片再发一遍，留着全部的话，一张截图在之后的每一轮里都要付一次钱，直到被压缩掉。
 * 同一次任务里新加的图片不受影响（它们在内存里，不经过这里）。
 */
import { appendFile, mkdir, readFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { botDir } from "#machine/home.ts";

/** 会话里的一条消息。完整结构由 pi 定义，这里只用到 `role`。 */
export type Msg = { role: string };

type ExtensionEntry = { customType: string; data: unknown };

/** 一个打开的会话文件。 */
export type Session = {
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
  /** 按调用顺序写入。当前任务可保留原消息供压缩定位，跨任务只保留已去除私有字段的记录。 */
  append(message: Msg, source?: string, saved?: Msg): Promise<void>;
  /**
   * 记录一次压缩。
   * @param firstKept 保留的第一条消息，必须是读回的或 `append` 过的那个对象；到现在为止的消息一条都不保留时不传
   * @returns 代替被压缩部分的摘要消息
   */
  compact(summary: string, firstKept: Msg | undefined): Promise<Msg>;
};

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
  const content = `（以下是这段对话里较早内容的摘要。原文在 ${file}，每行一条 JSON；摘要里没有的细节用 grep 到里面查，不要整个读出来）\n\n${summary}`;
  return { role: "user", content, timestamp: Date.now() } as Msg;
}

/**
 * 打开会话文件并读回上下文。文件不存在时是空会话。写坏的行（进程在写入时退出）跳过。
 * 调用方先用 `isSafeId` 检查过两个 id。
 */
export async function openSession(botId: string, sessionId: string): Promise<Session> {
  const file = join(botDir(botId), "sessions", `${sessionId}.jsonl`);
  const text = await readFile(file, "utf8").catch(() => "");
  const rows = text.split("\n").filter(Boolean);
  // 每条消息对象对应的行号，压缩时用来写 firstKept。
  const lineOf = new WeakMap<Msg, number>();
  const recorded = new Set<string>();
  let summary: string | undefined;
  let firstKept = 0;
  const loaded: [number, Msg][] = [];
  const extensions: [number, ExtensionEntry][] = [];
  rows.forEach((row, i) => {
    try {
      const record = JSON.parse(row);
      if (record.type === "message") {
        if (typeof record.source === "string") recorded.add(record.source);
        loaded.push([i, record.message]);
      }
      if (record.type === "extension" && typeof record.customType === "string")
        extensions.push([i, { customType: record.customType, data: record.data }]);
      if (record.type === "compaction") [summary, firstKept] = [record.summary, record.firstKept];
    } catch {
      // 写到一半的行，丢掉这一条
    }
  });
  const messages = loaded
    .filter(([i]) => i >= firstKept)
    .map(([i, message]) => (lineOf.set(message, i), message));
  const summarized = summary === undefined ? undefined : summaryMessage(summary, file);
  if (summarized) messages.unshift(summarized);
  const sent = dropOldImages(messages);
  // 换过图片的消息是新对象，也要记上行号：压缩时可能以它为保留的第一条。
  sent.forEach((message, i) => {
    const line = lineOf.get(messages[i]!);
    if (line !== undefined) lineOf.set(message, line);
  });

  let lines = rows.length;
  // 写入排成一条链，保证行号和文件里的实际顺序一致。
  // 进程退出可能留下没有换行的半条记录。下次写入先把它隔开，免得下一条也无法解析。
  let queue = mkdir(dirname(file), { recursive: true }).then(async () => {
    if (text && !text.endsWith("\n")) await appendFile(file, "\n");
  });
  const write = (record: Record<string, unknown>) => {
    queue = queue.then(() => appendFile(file, `${JSON.stringify(record)}\n`));
    return queue;
  };
  return {
    messages: sent,
    recorded,
    extensions: extensions.filter(([i]) => i >= firstKept).map(([, entry]) => entry),
    appendExtension(entry) {
      lines++;
      return write({ type: "extension", ...entry });
    },
    ...(summarized && { summary: summarized }),
    append(message, source, saved = message) {
      if (source !== undefined) recorded.add(source);
      lineOf.set(message, lines++);
      return write({ type: "message", message: saved, source });
    },
    async compact(newSummary, kept) {
      const line = (kept && lineOf.get(kept)) ?? lines;
      lines++;
      await write({ type: "compaction", summary: newSummary, firstKept: line });
      return summaryMessage(newSummary, file);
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
function estimate(m: Msg): number {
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
  return textTokens(json) + images * IMAGE_TOKENS;
}

/** 估算一组消息一共占用的 token，不含工具的定义。 */
export const contextTokens = (messages: Msg[]): number =>
  messages.reduce((sum, m) => sum + estimate(m), 0);

/**
 * 判断要不要压缩、从哪里切。估算超过上下文长度的 75% 或 20 万 token（取小的）时压缩，保留最近的约 30% 或 4 万 token（取小的）。
 * 最后一条消息总是保留。切点不落在工具结果上：往前挪到发起这批调用的那条回复，让调用和结果留在一起；
 * 这一批大到保留下来会超过上下文长度的一半时，改为往后挪，整批都交给摘要。
 * @param messages 要发给模型的消息，第一条可以是系统消息（不参与压缩）
 * @returns 保留部分的起点下标，等于消息条数时表示一条都不保留；不需要压缩时返回 `undefined`。`messages[起始..返回值)` 是要总结的部分
 */
export function planCompaction(messages: Msg[], contextWindow: number): number | undefined {
  const sizes = messages.map(estimate);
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
  if (kept > contextWindow * KEEP_SHARE_MAX) cut = after;
  return cut > start ? cut : undefined;
}
