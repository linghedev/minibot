/**
 * runner 端与 pi 的全部接触面：每个任务一个 pi-agent-core 的 `Agent`，模型请求经 `streamProxy` 发给 server 的
 * `/api/stream`，机器上没有模型凭证。这里把工具（`tools/shared.ts` 的 `ToolDef`）包装成 pi 的工具，把 `Agent` 的事件转成协议里的
 * `JobEvent`，每条消息结束时写进会话文件，上下文过长时请模型把较早的部分并进摘要（结果记进会话文件，什么时候压缩、从哪里切见 `sessions.ts`）。
 */
import {
  Agent,
  type AgentMessage,
  type AgentTool,
  type StreamFn,
  streamProxy,
} from "@earendil-works/pi-agent-core";
import type { Api, Model } from "@earendil-works/pi-ai";
import type { JobEvent, JobModel, JobStatus, Thinking } from "@minibot/protocol";
import { SUMMARY_PROMPT } from "#skills/builtin.ts";
import { contextTokens, type Msg, planCompaction, type Session, textTokens } from "./sessions.ts";
import { type ToolDef, truncate } from "#tools/shared.ts";

/** 一个执行中的任务。 */
export type AgentRun = {
  /** 插话，`images` 是一起交给模型的图片（D7：插话带来的图片附件）。任务已经结束时消息不会被处理。 */
  steer(text: string, images?: { mime: string; data: string }[]): void;
  /** 停止。正在执行的命令会被结束。 */
  abort(): void;
  /** 任务结束时兑现，不会 reject。 */
  done: Promise<{ status: JobStatus; error?: string }>;
};

/** `startAgent` 的参数。 */
export type RunOptions = {
  serverUrl: string;
  token: string;
  model: JobModel;
  /** 思考强度，交给主任务的 `Agent` 作为 `thinkingLevel`；不写等于 `off`。压缩上下文的那次请求总是不思考。 */
  thinking?: Thinking;
  systemPrompt: string;
  session: Session;
  tools: ToolDef[];
  prompt: string;
  /** 和 `prompt` 一起交给模型的图片（D7：图片附件，所选的模型支持图片输入时才有）。 */
  images?: { mime: string; data: string }[];
  /** 每一轮请求模型之前调用：工具清单变了时返回新的全部工具，换上之后模型就能调用（D5：任务中途新加的连接）。 */
  nextTools?(): ToolDef[] | undefined;
  /** 每条事件同步调用一次，按发生顺序。 */
  onEvent(event: JobEvent): void;
};

/** 网页上工具结果最多显示的字符数（PRD C-3）。给模型的结果不受这个限制。 */
const UI_OUTPUT_LIMIT = 4096;

// 交给摘要的对话最多占模型上下文长度的这个比例。Bot 换成上下文小得多的模型时，攒下的历史可能一次放不下。
const SUMMARY_INPUT_SHARE = 0.6;
// 压缩失败时，上下文没超过这个比例就先不压缩、接着做；超过了就让任务失败，再发下去也会被模型拒绝。
const FULL_SHARE = 0.9;
// 压缩失败后，上下文再多出这么多 token（或上下文长度的 5%，取小的）才重试，免得每一轮都多一次失败的请求。
const RETRY_TOKENS = 20_000;
// 摘要后面附上的消息原文一共最多多少字符（或上下文长度的 15%，取小的）。成员的一条消息最多 20000 个字符，截断时保留结尾的三分之二。
const REQUEST_CHARS = 30_000;

const toAgentTool = (def: ToolDef): AgentTool => ({
  name: def.name,
  label: def.name,
  description: def.description,
  parameters: def.parameters,
  execute: async (id, params, signal) => {
    const out = await def.execute(params as Record<string, unknown>, signal, id);
    const { text, images = [] } = typeof out === "string" ? { text: out } : out;
    return {
      content: [
        { type: "text", text },
        ...images.map((image) => ({
          type: "image" as const,
          data: image.data,
          mimeType: image.mime,
        })),
      ],
      details: undefined,
    };
  },
});

// 工具结果、用户消息的内容可能是字符串，也可能是文字和图片的数组，这里只取文字。
function contentText(content: unknown): string {
  if (typeof content === "string") return content;
  if (!Array.isArray(content)) return "";
  return content
    .map((c) =>
      c.type === "text"
        ? c.text
        : c.type === "toolCall"
          ? `[调用 ${c.name}] ${JSON.stringify(c.arguments)}`
          : "",
    )
    .filter(Boolean)
    .join("\n");
}

// 写成给摘要看的文字。超过 `maxTokens` 时丢掉最早的几条，写明丢了几条；最近的一条总是带上，太长就截断。
function transcript(messages: AgentMessage[], maxTokens: number): string {
  const entries = messages
    .map((m) => {
      if (m.role === "user") return `用户：${contentText(m.content)}`;
      if (m.role === "assistant") return `助手：${contentText(m.content)}`;
      if (m.role === "toolResult")
        return `[${m.toolName} 的结果] ${truncate(contentText(m.content), 2000)}`;
      return "";
    })
    .filter(Boolean)
    .map((entry) => truncate(entry, Math.floor(maxTokens)));
  let first = entries.length;
  let used = 0;
  while (first > 0) {
    used += textTokens(entries[first - 1]!);
    if (used > maxTokens && first < entries.length) break;
    first--;
  }
  const omitted = first > 0 ? [`（更早的 ${first} 条放不下，没有带上）`] : [];
  return [...omitted, ...entries.slice(first)].join("\n\n");
}

// 压缩时正在处理的消息原样附在摘要后面，不经过模型转述。之后的任务也会读到它，所以写明可能已经做完。
function quoteRequests(requests: AgentMessage[], contextWindow: number): string {
  if (requests.length === 0) return "";
  const limit = Math.floor(Math.min(contextWindow * 0.15, REQUEST_CHARS) / requests.length);
  const texts = requests.map((m) =>
    truncate(contentText((m as { content?: unknown }).content), limit),
  );
  return `\n\n## 压缩时正在处理的消息\n\n下面是原文，过长的中间有省略。后面的对话里可能已经做完了。\n\n${texts.join("\n\n")}`;
}

/**
 * 开始执行一个任务。会话里已有的消息作为上下文，`prompt` 作为这次的用户消息。
 * 同一进程里可以同时有多个，彼此不共享状态。
 */
export function startAgent(o: RunOptions): AgentRun {
  // SAFETY: server 下发的就是它的 pi 模型目录里的条目（只去掉了 headers），结构与 pi 的 Model 一致。
  const model = o.model as unknown as Model<Api>;
  const streamFn: StreamFn = (m, context, options) =>
    streamProxy(m, context, { ...options, authToken: o.token, proxyUrl: o.serverUrl });

  async function summarize(
    messages: AgentMessage[],
    previous: AgentMessage | undefined,
    signal?: AbortSignal,
  ): Promise<string> {
    // 摘要不需要思考，`thinkingLevel` 不写就是 off。
    const agent = new Agent({ initialState: { systemPrompt: SUMMARY_PROMPT, model }, streamFn });
    signal?.addEventListener("abort", () => agent.abort(), { once: true });
    const old = previous && contentText((previous as { content?: unknown }).content);
    const recent = transcript(messages, model.contextWindow * SUMMARY_INPUT_SHARE);
    await agent.prompt(
      old
        ? `<previous-summary>\n${old}\n</previous-summary>\n\n下面是这份摘要之后的对话：\n\n${recent}`
        : recent,
    );
    const last = agent.state.messages.at(-1);
    const text =
      last?.role === "assistant" && last.stopReason !== "error" && last.stopReason !== "aborted"
        ? contentText(last.content).trim()
        : "";
    if (!text) throw new Error(`压缩上下文失败：${agent.state.errorMessage ?? "没有得到摘要"}`);
    return text;
  }

  // 会话里原来就有的消息；不在里面的用户消息是这次任务的消息和插话。
  const history = new Set(o.session.messages as AgentMessage[]);
  // 现在的摘要，和它代替的最后一条消息（这次任务里还没有压缩过时没有）。之后每次请求都按它替换，不重复总结。
  let summary = o.session.summary as AgentMessage | undefined;
  let covered: AgentMessage | undefined;
  let retryAt = 0;
  async function transformContext(messages: AgentMessage[], signal?: AbortSignal) {
    const start = messages[0]?.role === "system" ? 1 : 0;
    const view =
      covered && summary
        ? [...messages.slice(0, start), summary, ...messages.slice(messages.indexOf(covered) + 1)]
        : messages;
    const cut = planCompaction(view as Msg[], model.contextWindow);
    const older = view.slice(start, cut ?? start).filter((m) => m !== summary);
    if (cut === undefined || older.length === 0) return view;
    const size = contextTokens(view as Msg[]);
    const full = size > model.contextWindow * FULL_SHARE;
    if (size < retryAt && !full) return view;
    let text: string;
    try {
      text = await summarize(older, summary, signal);
    } catch (error) {
      if (full || signal?.aborted) throw error;
      retryAt = size + Math.min(RETRY_TOKENS, model.contextWindow * 0.05);
      console.error(`runner: ${(error as Error).message}。上下文还放得下，这次先不压缩`);
      return view;
    }
    const last = older.at(-1)!;
    const requests = messages
      .slice(0, messages.indexOf(last) + 1)
      .filter((m) => m.role === "user" && !history.has(m));
    summary = (await o.session.compact(
      text + quoteRequests(requests, model.contextWindow),
      view[cut] as Msg | undefined,
    )) as AgentMessage;
    covered = last;
    return [...view.slice(0, start), summary, ...view.slice(cut)];
  }

  const agent = new Agent({
    initialState: {
      systemPrompt: o.systemPrompt,
      model,
      thinkingLevel: o.thinking ?? "off",
      tools: o.tools.map(toAgentTool),
      messages: o.session.messages as AgentMessage[],
    },
    streamFn,
    transformContext,
    // pi 在下一轮请求之前把新旧工具的差别写成一条系统消息告诉模型，这里只换掉能执行的工具。
    prepareNextTurnWithContext: ({ context }) => {
      const next = o.nextTools?.();
      return next ? { context: { ...context, tools: next.map(toAgentTool) } } : undefined;
    },
  });

  agent.subscribe(async (event) => {
    if (event.type === "message_update" && event.assistantMessageEvent.type === "text_delta") {
      o.onEvent({ kind: "delta", text: event.assistantMessageEvent.delta });
    } else if (event.type === "message_end" && event.message.role !== "system") {
      await o.session.append(event.message as Msg);
      if (event.message.role === "assistant")
        for (const block of event.message.content)
          if (block.type === "text" && block.text.trim())
            o.onEvent({ kind: "text", text: block.text });
    } else if (event.type === "tool_execution_start") {
      o.onEvent({
        kind: "tool_start",
        id: event.toolCallId,
        name: event.toolName,
        args: event.args,
      });
    } else if (event.type === "tool_execution_end") {
      const ok = !event.isError;
      const output = truncate(contentText(event.result?.content), UI_OUTPUT_LIMIT);
      o.onEvent({ kind: "tool_end", id: event.toolCallId, ok, output });
    }
  });

  let aborted = false;
  const done = (async (): Promise<{ status: JobStatus; error?: string }> => {
    try {
      const images = o.images?.map((image) => ({
        type: "image" as const,
        data: image.data,
        mimeType: image.mime,
      }));
      await agent.prompt(o.prompt, images);
    } catch (error) {
      return { status: aborted ? "cancelled" : "failed", error: (error as Error).message };
    }
    if (aborted) return { status: "cancelled" };
    const error = agent.state.errorMessage;
    return error ? { status: "failed", error } : { status: "succeeded" };
  })();

  return {
    steer: (text, images = []) =>
      agent.steer({
        role: "user",
        content:
          images.length === 0
            ? text
            : [
                { type: "text", text },
                ...images.map((image) => ({
                  type: "image" as const,
                  data: image.data,
                  mimeType: image.mime,
                })),
              ],
        timestamp: Date.now(),
      }),
    abort() {
      aborted = true;
      agent.abort();
    },
    done,
  };
}
