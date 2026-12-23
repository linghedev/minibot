/**
 * runner 端与 pi 的全部接触面：每个任务一个 pi-agent-core 的 `Agent`，模型请求经 `streamProxy` 发给 server 的
 * `/api/stream`，机器上没有模型凭证。这里把工具（`tools/shared.ts` 的 `ToolDef`）包装成 pi 的工具，把 `Agent` 的事件转成协议里的
 * `JobEvent`，每条消息结束时写进会话文件，上下文过长时请模型总结较早的部分（结果记进会话文件）。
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
import { type Msg, planCompaction, type Session } from "./sessions.ts";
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

const SUMMARY_PROMPT = `你负责压缩一段运维对话的上下文。把下面的对话总结成一份摘要，之后的工作只能看到这份摘要。
保留：用户要求做什么、已经做了哪些操作（命令、改过的文件和改动内容）、得到的关键结果和结论、还没完成的事。
省略寒暄和重复的输出。直接输出摘要。`;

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

function transcript(messages: AgentMessage[]): string {
  return messages
    .map((m) => {
      if (m.role === "user") return `用户：${contentText(m.content)}`;
      if (m.role === "assistant") return `助手：${contentText(m.content)}`;
      if (m.role === "toolResult")
        return `[${m.toolName} 的结果] ${truncate(contentText(m.content), 2000)}`;
      return "";
    })
    .filter(Boolean)
    .join("\n\n");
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

  async function summarize(messages: AgentMessage[], signal?: AbortSignal): Promise<string> {
    // 摘要不需要思考，`thinkingLevel` 不写就是 off。
    const agent = new Agent({ initialState: { systemPrompt: SUMMARY_PROMPT, model }, streamFn });
    signal?.addEventListener("abort", () => agent.abort(), { once: true });
    await agent.prompt(transcript(messages));
    const last = agent.state.messages.at(-1);
    if (last?.role !== "assistant" || last.stopReason === "error" || last.stopReason === "aborted")
      throw new Error(`压缩上下文失败：${agent.state.errorMessage ?? "没有得到摘要"}`);
    return contentText(last.content);
  }

  // 本任务内最近一次压缩：保留部分的第一条消息和代替它之前内容的摘要。之后每次请求都按它替换，不重复总结。
  let compacted: { firstKept: AgentMessage; summary: AgentMessage } | undefined;
  async function transformContext(messages: AgentMessage[], signal?: AbortSignal) {
    let view = messages;
    const keptAt = compacted ? messages.indexOf(compacted.firstKept) : -1;
    if (compacted && keptAt > 0)
      view = [...messages.slice(0, 1), compacted.summary, ...messages.slice(keptAt)];
    const cut = planCompaction(view as Msg[], model.contextWindow);
    if (cut === undefined) return view;
    const start = view[0]?.role === "system" ? 1 : 0;
    const text = await summarize(view.slice(start, cut), signal);
    const firstKept = view[cut];
    const summary = (await o.session.compact(text, firstKept as Msg)) as AgentMessage;
    if (firstKept) compacted = { firstKept, summary };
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
