/**
 * runner 和 pi 的接触面。启动时用 Pi 管理本机资源，每个任务用一个内存里的 AgentSession 加载工具、扩展和技能，
 * 模型请求经 streamProxy 交给 server，机器上没有模型凭证。历史和摘要仍由 sessions.ts 管理，
 * 任务结束就释放 pi 会话。这里还把模型和工具事件转成协议里的 JobEvent。
 */
import { basename, join, resolve } from "node:path";
import {
  Agent,
  type AgentEvent,
  type AgentMessage,
  type StreamFn,
  streamProxy,
} from "@earendil-works/pi-agent-core";
import {
  type Api,
  type AssistantMessage,
  InMemoryCredentialStore,
  type Model,
} from "@earendil-works/pi-ai";
import {
  type AgentSession,
  createAgentSession,
  DefaultPackageManager,
  DefaultResourceLoader,
  formatSkillsForPrompt,
  loadSkills,
  type ResolvedResource,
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
import type { Steered } from "./job-state.ts";
import { contextTokens, type Msg, planCompaction, type Session, textTokens } from "./sessions.ts";
import { type ToolDef, truncate } from "#tools/shared.ts";

// 和联网扩展共用 runner 的 Pi 目录。项目目录和登录用户的个人配置不决定 Bot 可以运行什么。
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
  return "已更新 Pi 包。重启这台机器上的 runner 后生效。";
}

/** 每个 runner 进程一份。握手只发 catalog，绝对路径只交给本机的 Pi。 */
export type PiResources = { catalog: PiCatalog; skills: Skill[]; extensions: string[] };

/** 启动时用 Pi 解析启用的包和本机资源。没有装好的包留给机器管理员处理，接任务时不联网安装。 */
export async function loadPiResources(): Promise<PiResources> {
  const { manager } = packages(dataDir);
  const resources = await manager.resolve(async () => {
    console.warn("runner: 有 Pi 包尚未安装，已跳过。用 minibot runner pi list 查看配置。");
    return "skip";
  });
  // Pi 还会发现 ~/.agents/skills，只信任显式配置、已安装的包和专用 agentDir 本身。
  const isEnabled = ({ enabled, metadata }: ResolvedResource) =>
    enabled &&
    metadata.scope === "user" &&
    (metadata.source !== "auto" || metadata.baseDir === agentDir);
  const extensions = resources.extensions.filter(isEnabled).map((r) => r.path);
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
    skillPaths: [...builtinPaths, ...resources.skills.filter(isEnabled).map((r) => r.path)],
  });
  for (const d of diagnostics) console.warn(`runner: Pi 技能 ${d.path ?? ""} ${d.message}`);
  const skills = loaded.filter((s) => skillNameSchema.safeParse(s.name).success);
  const catalog: PiCatalog = {
    skills: skills.map((s) => ({
      name: s.name,
      description: s.description.slice(0, 1024),
      builtin: builtinPaths.includes(s.filePath),
    })),
    extensions: ["pi-web-access", ...extensions.map((p) => basename(p).slice(0, 200))],
  };
  return { catalog, skills, extensions };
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
  serverUrl: string;
  token: string;
  model: JobModel;
  pi?: PiResources | undefined;
  /** 有同名成员技能时，以 server 上的版本为准，正文由任务在点名时才下载。 */
  memberSkills?: readonly string[];
  command?: SkillInvocation | undefined;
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
    // 把 minibot 的完整提示放在历史前面，避免 pi 将它作为一条增量系统消息插到历史之后。
    pi.on("before_agent_start", (event) => {
      const skills = formatSkillsForPrompt(
        event.systemPromptOptions.skills.filter((skill) => !o.memberSkills?.includes(skill.name)),
      );
      return { systemPrompt: skills ? o.systemPrompt + "\n\n" + skills.trim() : o.systemPrompt };
    });
    // 扩展按编号在进程内查找结果。多个 Bot 并发时，只允许取本会话登记过的编号。
    pi.on("tool_call", (event, ctx) => {
      if (event.toolName !== "get_search_content") return;
      const id = event.input.responseId;
      const found = ctx.sessionManager
        .getBranch()
        .some(
          (entry) =>
            entry.type === "custom" &&
            entry.customType === WEB_RESULTS &&
            typeof entry.data === "object" &&
            entry.data !== null &&
            "id" in entry.data &&
            entry.data.id === id,
        );
      if (!found)
        return { block: true, reason: "本次对话没有这条搜索结果，请重新搜索或抓取网页。" };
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

async function createSession(o: RunOptions, model: Model<Api>) {
  // 扩展在模块初始化时定位 web-search.json，默认只读这台 runner 自己的配置。
  process.env.PI_CODING_AGENT_DIR ??= agentDir;
  // @ts-expect-error pi-web-access 的发布包没有为编译后的入口提供类型声明。
  const { default: webAccess } = await import("pi-web-access/dist/index.js");
  const settingsManager = SettingsManager.inMemory(
    {
      compaction: { enabled: false },
      retry: { enabled: true },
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
    cwd: dataDir,
    agentDir,
    settingsManager,
    systemPrompt: o.systemPrompt,
    noContextFiles: true,
    // 仅加载握手时公布的本机资源。保留 Pi 对技能命令、扩展钩子和增量资源的处理。
    noSkills: true,
    additionalSkillPaths:
      o.pi?.skills.filter((s) => !o.memberSkills?.includes(s.name)).map((s) => s.filePath) ?? [],
    additionalExtensionPaths: o.pi?.extensions ?? [],
    noThemes: true,
    noPromptTemplates: true,
    noExtensions: true,
    extensionFactories: [jobExtension(o), webAccess],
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
    streamSimple: (_model, context, options) =>
      streamProxy(model, context, { ...options, ...auth }),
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
    // 直接向模型声明联网工具，不需要它先调用 web_enable。
    excludeTools: ["web_enable"],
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

async function steer(current: AgentSession, input: Steered) {
  await current.steer(
    skillInput(current, input.text, input.command),
    input.images.map((i) => ({ type: "image" as const, data: i.data, mimeType: i.mime })),
  );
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

  async function recordMessage(message: AgentMessage) {
    await o.session.append(message as Msg);
    if (message.role === "assistant")
      for (const block of message.content)
        if (block.type === "text" && block.text.trim())
          o.onEvent({ kind: "text", text: block.text });
  }

  // Pi 在 message_end 之后才决定要不要重试。等它决定后再把最终失败写进会话。
  let failure: AssistantMessage | undefined;
  async function onAgentEvent(event: AgentEvent) {
    if (event.type === "agent_start" && aborted) {
      session?.agent.abort();
    } else if (
      event.type === "message_update" &&
      event.assistantMessageEvent.type === "text_delta"
    ) {
      o.onEvent({ kind: "delta", text: event.assistantMessageEvent.delta });
    } else if (event.type === "message_end" && event.message.role !== "system") {
      if (event.message.role === "assistant" && event.message.stopReason === "error")
        failure = event.message;
      else await recordMessage(event.message);
    } else if (event.type === "tool_execution_start") {
      const extension =
        !event.toolName.startsWith("mcp__") &&
        !o.tools.some((t) => t.name === event.toolName) &&
        !["web_search", "fetch_content", "get_search_content", "source_check"].includes(
          event.toolName,
        );
      o.onEvent({
        kind: "tool_start",
        id: event.toolCallId,
        name: extension ? `pi__${event.toolName}` : event.toolName,
        args: extension ? undefined : event.args,
      });
    } else if (event.type === "tool_execution_end") {
      const ok = !event.isError;
      const output = truncate(contentText(event.result?.content), UI_OUTPUT_LIMIT);
      o.onEvent({ kind: "tool_end", id: event.toolCallId, ok, output });
    }
  }

  let session: AgentSession | undefined;
  let early: Steered[] | undefined = [];
  let aborted = false;
  const done = (async (): Promise<{ status: JobStatus; error?: string }> => {
    try {
      session = await createSession(o, model);
      const firstNewEntry = session.sessionManager.getEntryCount();
      await session.bindExtensions({});
      if (aborted) return { status: "cancelled" };
      const agent = session.agent;
      // 行号按消息对象记在会话里。在扩展复制消息之前做压缩，保留 pi 自己的上下文处理。
      const project = agent.transformContext;
      agent.transformContext = async (messages, signal) => {
        // 工具定义和变更也在系统消息里。全部留给 pi 合并，不计入历史，也不能随旧消息一起被摘要替换。
        const system = messages.filter((m) => m.role === "system");
        const conversation = messages.filter((m) => m.role !== "system");
        const compacted = [...system, ...(await transformContext(conversation, signal))];
        return project ? project(compacted, signal) : compacted;
      };
      // Agent 会等订阅者写完日志再进入下一轮，保证压缩时已经有行号。
      agent.subscribe(onAgentEvent);
      session.subscribe((event) => {
        if (event.type !== "auto_retry_start") return;
        o.onEvent({ kind: "text", text: "", retryAt: Date.now() + Math.ceil(event.delayMs) });
        failure = undefined;
      });
      for (const input of early) await steer(session, input);
      early = undefined;
      const images = o.images?.map((image) => ({
        type: "image" as const,
        data: image.data,
        mimeType: image.mime,
      }));
      await session.prompt(skillInput(session, o.prompt, o.command), {
        expandPromptTemplates: Boolean(o.command),
        ...(images && { images }),
      });
      if (failure) await recordMessage(failure);
      for (const entry of session.sessionManager.getEntries().slice(firstNewEntry)) {
        if (entry.type === "custom" && entry.customType === WEB_RESULTS)
          await o.session.appendExtension({ customType: entry.customType, data: entry.data });
      }
      if (aborted) return { status: "cancelled" };
      const error = agent.state.errorMessage;
      return error ? { status: "failed", error } : { status: "succeeded" };
    } catch (error) {
      return { status: aborted ? "cancelled" : "failed", error: (error as Error).message };
    } finally {
      if (session) {
        await session.extensionRunner.emit({ type: "session_shutdown", reason: "quit" });
        session.dispose();
        session = undefined;
      }
    }
  })();

  return {
    async steer(text, images = [], command) {
      const input = { text, images, command };
      if (early) early.push(input);
      else if (session) await steer(session, input);
    },
    abort() {
      aborted = true;
      void session?.abort();
    },
    done,
  };
}
