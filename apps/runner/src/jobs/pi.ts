/**
 * runner 和 Pi 的接触面。每个任务由独立的 Pi Durable Harness 执行，模型请求只经 server 的代理发送。
 * AgentSession 只管理本机技能、扩展与工具。已提交的 Durable 消息按来源写入 Bot 的长期日志，
 * 检查点跟着任务发件箱清理，之后的任务仍从 sessions.ts 读取原对话和摘要。
 */
import { BACKGROUND_CONTEXT as ctx } from "@earendil-works/chord/context";
import {
  type Conversation,
  type ConversationView,
  createRegistry,
  defineExtension,
  defineTool,
  type EntryRecord,
  GenerationTask,
  Harness,
  hook,
  type LiveState,
  MemoryStorage,
} from "@earendil-works/pi-durable";
import { openNodeJsonlStorage } from "@earendil-works/pi-durable/storage/jsonl/node";
import { join, resolve } from "node:path";
import {
  Agent,
  type AgentMessage,
  type StreamFn,
  streamProxy,
} from "@earendil-works/pi-agent-core";
import {
  type Api,
  createAssistantMessageEventStream,
  createInitialSystemMessage,
  getCurrentTools,
  normalizeContext,
  type Message,
  type UserMessage,
  InMemoryCredentialStore,
  type Model,
} from "@earendil-works/pi-ai";
import {
  type AgentSession,
  createAgentSession,
  convertToLlm,
  DefaultPackageManager,
  DefaultResourceLoader,
  formatSkillsForPrompt,
  loadSkills,
  type Skill,
  type ExtensionFactory,
  ModelRuntime,
  SessionManager,
  SettingsManager,
  type ToolDefinition,
} from "@earendil-works/pi-coding-agent";
import {
  type JobEvent,
  type JobModel,
  type JobStatus,
  type Thinking,
  type PiCatalog,
  skillNameSchema,
} from "@minibot/protocol";
import { materialize } from "#features/skill.ts";
import { dataDir } from "#machine/home.ts";
import { builtinCommands, SUMMARY_PROMPT } from "#skills/builtin.ts";
import { committedEvents } from "./durable-events.ts";
import type { Steered } from "./job-state.ts";
import { contextTokens, type Msg, planCompaction, type Session, textTokens } from "./sessions.ts";
import { webTools } from "#tools/web.ts";
import { type ToolDef, truncate } from "#tools/shared.ts";

// 包管理仅供本机命令行使用。任务的资源加载指向独立的内置目录。
const agentDir = resolve(process.env.PI_CODING_AGENT_DIR ?? join(dataDir, "pi"));

function packages(cwd: string) {
  const settingsManager = SettingsManager.create(cwd, agentDir, { projectTrusted: false });
  const check = () => {
    const [failure] = settingsManager.drainErrors();
    if (failure) throw failure.error;
  };
  check();
  return {
    manager: new DefaultPackageManager({ cwd, agentDir, settingsManager }),
    async flush() {
      await settingsManager.flush();
      check();
    },
  };
}

/** 仅供机器上的命令行调用。Pi 自己解析包来源、安装依赖并维护 settings.json。 */
export async function managePiPackages(args: string[]): Promise<string> {
  const [action, source] = args;
  const { manager, flush } = packages(process.cwd());
  if (action === "list" && args.length === 1) {
    return (
      manager
        .listConfiguredPackages()
        .map((p) => p.source)
        .join("\n") || "没有配置 Pi 包"
    );
  }
  if (action === "install" && source && args.length === 2) await manager.installAndPersist(source);
  else if (action === "remove" && source && args.length === 2) {
    if (!(await manager.removeAndPersist(source))) throw new Error("没有配置这个 Pi 包");
  } else if (action === "update" && args.length <= 2) await manager.update(source);
  else
    throw new Error(
      "用法：minibot runner pi list | install <来源> | update [来源] | remove <来源>",
    );
  await flush();
  return "已更新本机 Pi 包。隔离工作环境不会执行本机安装的扩展或技能。";
}

/** 每个 runner 进程一份。握手只发 catalog，绝对路径只交给本机的 Pi。 */
export type PiResources = { catalog: PiCatalog; skills: Skill[] };

/** 任务运行时只加载随发布物提供的技能。管理员的个人配置和已安装包不属于 Bot 工作区。 */
export async function loadPiResources(): Promise<PiResources> {
  const builtinPaths = await Promise.all(
    builtinCommands.map(async ({ name, markdown }) => {
      const dir = join(dataDir, "builtin-skills", name);
      await materialize(dir, [
        { path: "SKILL.md", content: Buffer.from(markdown), executable: false },
      ]);
      return join(dir, "SKILL.md");
    }),
  );
  const { skills: loaded, diagnostics } = loadSkills({
    cwd: dataDir,
    agentDir,
    includeDefaults: false,
    skillPaths: builtinPaths,
  });
  for (const d of diagnostics) console.warn(`runner: Pi 技能 ${d.path ?? ""} ${d.message}`);
  const skills = loaded.filter((s) => skillNameSchema.safeParse(s.name).success);
  const catalog: PiCatalog = {
    skills: skills.map((s) => ({
      name: s.name,
      description: s.description.slice(0, 1024),
      builtin: builtinPaths.includes(s.filePath),
    })),
    extensions: [],
  };
  return { catalog, skills };
}

/** 成员用 / 点名的技能。成员技能的本地文件由任务令牌取回，机器技能只允许按本次清单取用。 */
export type SkillInvocation = { name: string; file?: string };

/** 一个执行中的任务。 */
export type AgentRun = {
  /** 插话，`images` 是一起交给模型的图片（D7：插话带来的图片附件）。任务已经结束时消息不会被处理。 */
  steer(
    text: string,
    images?: { mime: string; data: string }[],
    command?: SkillInvocation,
  ): Promise<void>;
  /** 停止。正在执行的命令会被结束。 */
  abort(): void;
  /** 任务结束时兑现，不会 reject。 */
  done: Promise<{ status: JobStatus; error?: string }>;
};

/** `startAgent` 的参数。 */
export type RunOptions = {
  /** 同一任务重启后仍用原来的请求编号。独立调用没给目录时用内存存储。 */
  jobId?: string;
  durableDir?: string | undefined;
  /** 异常重启前已交给发件箱的事件，包括已经确认的。 */
  priorEvents?: readonly JobEvent[] | undefined;
  serverUrl: string;
  token: string;
  model: JobModel;
  pi?: PiResources | undefined;
  /** 有同名成员技能时，以 server 上的版本为准，正文由任务在点名时才下载。 */
  memberSkills?: readonly string[];
  command?: SkillInvocation | undefined;
  /** 思考强度，交给主任务作为 `thinkingLevel`；不写等于 `off`。压缩上下文的那次请求总是不思考。 */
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
const WEB_RESULTS = "web-search-results";

// 交给摘要的对话最多占模型上下文长度的这个比例。Bot 换成上下文小得多的模型时，攒下的历史可能一次放不下。
const SUMMARY_INPUT_SHARE = 0.6;
// 压缩失败时，上下文没超过这个比例就先不压缩、接着做；超过了就让任务失败，再发下去也会被模型拒绝。
const FULL_SHARE = 0.9;
// 压缩失败后，上下文再多出这么多 token（或上下文长度的 5%，取小的）才重试，免得每一轮都多一次失败的请求。
const RETRY_TOKENS = 20_000;
// 摘要后面附上的消息原文一共最多多少字符（或上下文长度的 15%，取小的）。成员的一条消息最多 20000 个字符，截断时保留结尾的三分之二。
const REQUEST_CHARS = 30_000;

const toAgentTool = (def: ToolDef): ToolDefinition => ({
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

// 连接工具会在一次任务中增加、更新或停用。turn_end 在所有工具返回后、下一轮生成工具清单前触发。
function jobExtension(o: RunOptions): ExtensionFactory {
  return (pi) => {
    let current = o.tools;
    for (const tool of current) pi.registerTool(toAgentTool(tool));
    const web = webTools({
      history: o.session.extensions,
      save: (entry) => pi.appendEntry(entry.customType, entry.data),
    });
    for (const tool of web) pi.registerTool(toAgentTool(tool));
    // 把 minibot 的完整提示放在历史前面，避免 pi 将它作为一条增量系统消息插到历史之后。
    pi.on("before_agent_start", (event) => {
      const skills = formatSkillsForPrompt(
        event.systemPromptOptions.skills.filter((skill) => !o.memberSkills?.includes(skill.name)),
      );
      return { systemPrompt: skills ? o.systemPrompt + "\n\n" + skills.trim() : o.systemPrompt };
    });
    pi.on("turn_end", () => {
      const next = o.nextTools?.();
      if (!next) return;
      const previous = new Set(current.map((tool) => tool.name));
      const others = pi.getActiveTools().filter((name) => !previous.has(name));
      for (const tool of next) pi.registerTool(toAgentTool(tool));
      pi.setActiveTools([...next.map((tool) => tool.name), ...others]);
      current = next;
    });
  };
}

async function createSession(
  o: RunOptions,
  model: Model<Api>,
  request: (messages: readonly Message[], signal?: AbortSignal) => Promise<Message[]>,
) {
  const settingsManager = SettingsManager.inMemory(
    {
      compaction: { enabled: false },
      retry: { enabled: false },
      cacheWarming: "off",
      images: { autoResize: false },
    },
    { projectTrusted: false },
  );
  const sessionManager = SessionManager.inMemory(dataDir);
  for (const message of o.session.messages) {
    sessionManager.appendMessage(message as Parameters<SessionManager["appendMessage"]>[0]);
  }
  for (const entry of o.session.extensions)
    sessionManager.appendCustomEntry(entry.customType, entry.data);
  const resourceLoader = new DefaultResourceLoader({
    cwd: join(dataDir, "builtin-skills"),
    agentDir: join(dataDir, "builtin-skills"),
    settingsManager,
    systemPrompt: o.systemPrompt,
    noContextFiles: true,
    // 只把可信的内置技能交给 Pi。团队技能按本次任务令牌单独获取。
    noSkills: true,
    additionalSkillPaths:
      o.pi?.skills.filter((s) => !o.memberSkills?.includes(s.name)).map((s) => s.filePath) ?? [],
    noThemes: true,
    noPromptTemplates: true,
    noExtensions: true,
    extensionFactories: [jobExtension(o)],
  });
  await resourceLoader.reload();
  const [failure] = resourceLoader.getExtensions().errors;
  if (failure) throw new Error(`加载 pi 扩展失败：${failure.error}`);

  // pi 在请求前检查模型的认证。只注册一个经 server 转发的供应商，任务令牌只在请求 /api/stream 时使用。
  const modelRuntime = await ModelRuntime.create({
    credentials: new InMemoryCredentialStore(),
    modelsPath: null,
    refreshOnCreate: false,
  });
  const proxy = { ...model, provider: "minibot", baseUrl: o.serverUrl };
  const auth = { authToken: o.token, proxyUrl: o.serverUrl };
  modelRuntime.registerNativeProvider({
    id: proxy.provider,
    name: "minibot",
    auth: { apiKey: { name: "minibot", resolve: async () => ({ auth: {} }) } },
    getModels: () => [proxy],
    stream: (_model, context, options) => streamProxy(model, context, { ...options, ...auth }),
    streamSimple: (_model, context, options) => {
      const output = createAssistantMessageEventStream();
      // Durable 会合并短时间内的进度。网页保留逐段到达的文字，重试和最终结果等检查点提交后再发。
      void (async () => {
        const messages = await request(context.messages, options?.signal);
        const stream = streamProxy(model, normalizeContext({ messages }), { ...options, ...auth });
        for await (const event of stream) {
          if (event.type === "text_delta") o.onEvent({ kind: "delta", text: event.delta });
          // 部分兼容服务只报 token 数，Durable 从第二轮开始要把费用的每一项相加。
          const final =
            event.type === "done"
              ? event.message
              : event.type === "error"
                ? event.error
                : undefined;
          if (final)
            final.usage.cost ??= { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 };
          output.push(event);
        }
        output.end(await stream.result());
      })().catch((error: Error) => {
        output.push({
          type: "error",
          reason: "error",
          error: {
            role: "assistant",
            api: model.api,
            provider: model.provider,
            model: model.id,
            content: [],
            timestamp: Date.now(),
            stopReason: "error",
            errorMessage: error.message,
            usage: {
              input: 0,
              output: 0,
              cacheRead: 0,
              cacheWrite: 0,
              totalTokens: 0,
              cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 },
            },
          },
        });
      });
      return output;
    },
  });
  const { session } = await createAgentSession({
    cwd: dataDir,
    agentDir,
    sessionManager,
    settingsManager,
    modelRuntime,
    model: proxy,
    thinkingLevel: o.thinking ?? "off",
    resourceLoader,
    noTools: "builtin",
  });
  return session;
}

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

// 成员技能只给当前会话。交给 Pi 展开时保留 server 拼好的背景、引用和附件说明。
function skillInput(current: AgentSession, text: string, command?: SkillInvocation) {
  if (!command) return text;
  const { name, file } = command;
  const loader = current.resourceLoader;
  if (file)
    loader.extendResources({
      skillPaths: [
        { path: file, metadata: { source: "minibot", scope: "temporary", origin: "top-level" } },
      ],
    });
  const skill = loader.getSkills().skills.find((s) => s.name === name);
  if (!skill || (file && resolve(file) !== skill.filePath)) throw new Error(`无法加载技能 ${name}`);
  return `/skill:${name} ${text}`;
}

// 技能由 Pi 处理命令、文件和引用目录。普通正文中的 /skill: 不作为已授权的技能执行。
async function userContent(
  session: AgentSession,
  input: Steered,
  steer: boolean,
): Promise<UserMessage["content"] | undefined> {
  const images = input.images.map((i) => ({
    type: "image" as const,
    data: i.data,
    mimeType: i.mime,
  }));
  if (input.command) {
    await session.steer(skillInput(session, input.text, input.command), images);
    const [prepared] = session.agent.peekQueuedMessages();
    session.clearQueue();
    return prepared?.role === "user" ? prepared.content : undefined;
  }
  const event = await session.extensionRunner.emitInput(
    input.text,
    images,
    "interactive",
    steer ? "steer" : undefined,
  );
  if (event.action === "handled") return;
  if (event.action === "transform")
    return [{ type: "text", text: event.text }, ...(event.images ?? images)];
  return [{ type: "text", text: input.text }, ...images];
}

// Durable 在调用前校验参数、提交调用意图，默认不重放中途退出的有副作用工具。仍让本机扩展检查调用和结果。
function durableTools(session: AgentSession) {
  const runner = session.extensionRunner;
  return session.agent.state.tools.map((tool) =>
    defineTool({
      name: tool.name,
      description: tool.description,
      parameters: tool.parameters,
      ...(tool.executionMode && { executionMode: tool.executionMode }),
      // 由 Server 按父任务和工具调用编号去重的操作，恢复时只重新等待原结果。
      ...(tool.name === "delegate_task" && { replay: "safe", executionMode: "parallel" }),
      ...(tool.name === "device" && { replay: "safe", executionMode: "sequential" }),
      async execute(args, api, context) {
        const input = args as Record<string, unknown>;
        const call = { toolName: tool.name, toolCallId: api.callId, input };
        const gate = await runner.emitToolCall({ type: "tool_call", ...call });
        if (gate?.block) throw new Error(gate.reason ?? "Pi 扩展拒绝了工具调用");
        const result = await tool.execute(api.callId, input, context.abortSignal);
        const changed = await runner.emitToolResult({
          type: "tool_result",
          ...call,
          content: result.content,
          details: result.details,
          isError: false,
        });
        return { output: changed?.content ?? result.content, isError: changed?.isError ?? false };
      },
    }),
  );
}

function reportMessage(o: RunOptions, message: Message, send: (event: JobEvent) => void) {
  if (message.role === "assistant") {
    for (const block of message.content) {
      if (block.type === "text" && block.text.trim()) send({ kind: "text", text: block.text });
      if (block.type !== "toolCall" || message.stopReason !== "toolUse") continue;
      const extension =
        !block.name.startsWith("mcp__") &&
        !o.tools.some((t) => t.name === block.name) &&
        !["web_search", "fetch_content", "get_search_content", "source_check"].includes(block.name);
      send({
        kind: "tool_start",
        id: block.id,
        name: extension ? `pi__${block.name}` : block.name,
        args: extension || block.name === "device" ? undefined : block.arguments,
      });
    }
  } else if (message.role === "toolResult") {
    send({
      kind: "tool_end",
      id: message.toolCallId,
      ok: !message.isError,
      output:
        message.toolName === "device"
          ? ""
          : truncate(contentText(message.content), UI_OUTPUT_LIMIT),
    });
  }
}

// 设备名单和操作参数只供当前任务使用。后续任务可能由另一名成员或另一个模型处理。
function historyMessage(message: AgentMessage): AgentMessage {
  if (
    message.role === "assistant" &&
    message.content.some((block) => block.type === "toolCall" && block.name === "device")
  ) {
    return {
      ...message,
      content: message.content.flatMap((block) => {
        if (block.type === "thinking") return [];
        if (block.type === "toolCall" && block.name === "device")
          return [{ ...block, arguments: {} }];
        return [block];
      }),
    };
  }
  if (message.role === "toolResult" && message.toolName === "device")
    return {
      role: "toolResult",
      toolName: "device",
      toolCallId: message.toolCallId,
      timestamp: message.timestamp,
      isError: message.isError,
      content: [
        {
          type: "text",
          text: message.isError ? "设备请求未完成" : "设备步骤已结束，如需新操作请重新确认授权。",
        },
      ],
    };
  return message;
}

// 已经提交的每条工作记录只投影一次。历史日志与发件箱分别去重，任一边没写完都可以补齐。
function observeJob(o: RunOptions, session: AgentSession) {
  const messages = [...o.session.messages] as AgentMessage[];
  const send = committedEvents(o.priorEvents, o.onEvent);
  const seen = new Set<EntryRecord["id"]>();
  const ids = new Map<AgentMessage, string>();
  let retryAt: number | undefined;
  let pending = Promise.resolve();
  let failure: Error | undefined;
  let turn = 0;

  function record(entry: EntryRecord) {
    if (seen.has(entry.id)) return;
    seen.add(entry.id);
    const message = entry.model?.[0];
    if (!message || message.role === "system") return;
    // Durable 自身保存每个失败的尝试以供诊断，给模型的历史只带成功的轮次。
    if (
      message.role === "assistant" &&
      (message.stopReason === "aborted" || message.stopReason === "error")
    )
      return;
    const source = o.jobId && `${o.jobId}/${entry.id}`;
    reportMessage(o, message, send);
    if (source && o.session.recorded?.has(source)) return;
    messages.push(message);
    ids.set(message, session.sessionManager.appendMessage(message));
    pending = pending
      .then(async () => {
        await o.session.append(message, source, historyMessage(message));
        await session.extensionRunner.emitMessageEnd({ type: "message_end", message });
      })
      .catch((error: Error) => {
        failure ??= error;
      });
  }

  function advance(view: ConversationView) {
    for (const entry of view.entries) record(entry);
    const live = view.docs["pi.live"] as LiveState | undefined;
    const next = live?.generation?.retry?.at;
    if (next && next !== retryAt) o.onEvent({ kind: "text", text: "", retryAt: Math.ceil(next) });
    retryAt = next;
  }

  async function flush() {
    await pending;
    if (failure) throw failure;
  }

  async function turnEnd() {
    await flush();
    const index = messages.findLastIndex((m) => m.role === "assistant");
    const message = messages[index];
    if (!message) return;
    const toolResults = messages.slice(index + 1).filter((m) => m.role === "toolResult");
    const boundary = await session.extensionRunner.emitBoundary(
      {
        type: "turn_end",
        turnIndex: turn++,
        message,
        toolResults,
        messageEntryId: ids.get(message) ?? "",
        toolResultEntryIds: toolResults.map((m) => ids.get(m) ?? ""),
        outcome: "completed",
      },
      () => ({
        contextEntries: session.sessionManager.buildSessionProjection().entries,
        contextMessages: messages,
        llmMessages: convertToLlm(messages),
        pendingMessages: [],
        canContinue: toolResults.length > 0,
      }),
    );
    for (const entry of boundary.entries) {
      if (entry.type === "custom")
        session.sessionManager.appendCustomEntry(entry.customType, entry.data);
    }
  }
  return { messages, record, advance, flush, turnEnd };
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
    const recent = transcript(
      messages.map(historyMessage),
      model.contextWindow * SUMMARY_INPUT_SHARE,
    );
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
    const view =
      covered && summary ? [summary, ...messages.slice(messages.indexOf(covered) + 1)] : messages;
    const cut = planCompaction(view as Msg[], model.contextWindow);
    if (cut === undefined) return view;
    const older = view.slice(0, cut).filter((m) => m !== summary);
    if (older.length === 0) return view;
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
    return [summary, ...view.slice(cut)];
  }

  let session: AgentSession | undefined;
  let root: Conversation | undefined;
  let harness: Harness | undefined;
  let early: Steered[] | undefined = [];
  let aborted = false;
  let steering = Promise.resolve();
  let stop: Promise<void> | undefined;

  function submitSteer(input: Steered) {
    steering = steering.then(async () => {
      if (!session || !root || aborted) return;
      const content = await userContent(session, input, true);
      if (content && !aborted)
        await root.submit({ type: "input", content, whenBusy: "steer" }, ctx);
    });
    return steering;
  }

  const done = (async (): Promise<{ status: JobStatus; error?: string }> => {
    try {
      const current = await createSession(o, model, async (incoming, signal) => {
        await log.flush();
        const compacted = await transformContext(log.messages, signal);
        const system = createInitialSystemMessage(systemPrompt, getCurrentTools(incoming));
        const messages = [...(system ? [system] : []), ...compacted];
        return convertToLlm(await current.extensionRunner.emitContext(messages));
      });
      session = current;
      const firstNewEntry = current.sessionManager.getEntryCount();
      await current.bindExtensions({});
      if (aborted) return { status: "cancelled" };
      const content = await userContent(
        current,
        { text: o.prompt, images: o.images ?? [], command: o.command },
        false,
      );
      if (!content) return { status: "succeeded" };
      const extensions = current.extensionRunner;
      const prepared = await extensions.emitBeforeAgentStart(
        {
          messageType: "user",
          prompt: contentText(content),
          images:
            typeof content === "string" ? [] : content.filter((block) => block.type === "image"),
        },
        extensions.createCommandContext().getSystemPromptOptions(),
      );
      const systemPrompt = prepared.systemPromptOptions.forceSystemPrompt ?? o.systemPrompt;
      const log = observeJob(o, current);
      const registry = createRegistry();
      function install() {
        registry.install(
          defineExtension({
            name: "minibot",
            tools: durableTools(current),
            hooks: [
              hook(GenerationTask, {
                // 一个工具回合完整落盘后再切换连接，下一次请求会在声明中看到变化。
                async afterTools() {
                  await log.turnEnd();
                  install();
                  return undefined;
                },
              }),
            ],
          }),
        );
      }
      install();
      const storage = o.durableDir
        ? await openNodeJsonlStorage(o.durableDir, ctx)
        : new MemoryStorage();
      harness = await Harness.open(
        storage,
        {
          models: current.modelRuntime,
          registry,
          settings: {
            // 压缩需要更新跨任务共用的 Bot 摘要，不能只压缩本任务的检查点。
            compaction: { enabled: false },
            retry: { enabled: true, maxRetries: 3, baseDelayMs: 2000 },
            afterFailedRun: "withdraw",
          },
        },
        ctx,
      );
      root = await harness.root(ctx, {
        agent: {
          model: { provider: "minibot", modelId: model.id },
          thinkingLevel: o.thinking ?? "off",
        },
      });
      // 会话视图只含最近的记录。先按顺序补齐更早的记录，调度器启动后再跟随每次提交。
      if (o.durableDir) {
        let page = await root.entries({ order: "ascending" }, 100, undefined, ctx);
        for (;;) {
          for (const entry of page.items) log.record(entry);
          if (!page.next) break;
          page = await root.entries({ order: "ascending" }, 100, page.next, ctx);
        }
      }
      const observer = await harness.observeConversation(
        root.id,
        {
          advance(call) {
            if (call.kind === "value") log.advance(call.value);
          },
          end() {},
        },
        ctx,
      );
      log.advance(observer.value);
      if (aborted) return { status: "cancelled" };
      await extensions.emit({ type: "agent_start" });
      const first = await root.submit(
        { type: "input", content, ...(o.jobId && { requestId: o.jobId }) },
        ctx,
      );
      for (const input of early) await submitSteer(input);
      early = undefined;
      if (aborted) await root.abort(ctx);
      const settled = await first.wait(ctx);
      await steering;
      await root.waitForIdle(ctx);
      await log.flush();
      if (settled.status === "done" && !aborted) await log.turnEnd();
      await extensions.emit({
        type: "agent_end",
        messages: log.messages.slice(o.session.messages.length),
      });
      for (const entry of current.sessionManager.getEntries().slice(firstNewEntry)) {
        if (entry.type === "custom" && entry.customType === WEB_RESULTS)
          await o.session.appendExtension({ customType: entry.customType, data: entry.data });
      }
      if (aborted) return { status: "cancelled" };
      if (settled.status === "unanswered")
        return {
          status: "failed",
          error: typeof settled.detail === "string" ? settled.detail : settled.reason,
        };
      return { status: "succeeded" };
    } finally {
      try {
        await stop;
        await harness?.close(ctx);
      } finally {
        if (session) {
          await session.extensionRunner.emit({ type: "session_shutdown", reason: "quit" });
          session.dispose();
          session = undefined;
        }
      }
    }
  })().catch((error: Error) => ({
    status: aborted ? ("cancelled" as const) : ("failed" as const),
    error: error.message,
  }));

  return {
    async steer(text, images = [], command) {
      const input = { text, images, command };
      if (early) early.push(input);
      else if (session) await submitSteer(input);
    },
    abort() {
      aborted = true;
      stop ??= root?.abort(ctx);
    },
    done,
  };
}
