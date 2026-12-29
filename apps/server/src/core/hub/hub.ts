/**
 * runner 连接与执行中的任务：校验 `hello` 并交给握手鉴权（`createHub` 的第一个参数，见 `features/machines/machine-auth.service.ts`）、每台机器只保留最新的一条连接、下发任务、
 * 收 `event`/`done` 并拼出 Bot 的回复、发放和回收 `/api/stream` 用的任务令牌。
 *
 * 这里只有执行中的任务：任务一结束就从内存里删掉，结束时的内容经 `onJobEnd` 交出去，由对话这个功能（`features/chats/`）写进 `runs` 和 `messages` 表。
 * server 重启后内存里的任务都没了，runner 在 `hello` 里报上来的、这里不认识的任务一律让它停止（发 `abort`）：
 * 它的任务令牌已经失效，模型请求不会再成功，对话这个功能在启动时已经把库里这些任务标成了失败（`runs.service.ts` 的 `recover`）。
 * 事件按 `seq` 去重：runner 重连后会补发 server 没确认的部分，重复的直接丢掉。
 * runner 进程异常退出后，只有凭证核对通过、原任务仍属于这台机器且没有被停止的任务才重投；重投用原来的任务令牌。
 *
 * Bot 的回复在内存里就是接口约定的 `Part[]`（`@minibot/protocol/api`）。runner 的四种事件这样变成它：
 * `delta` 追加到末尾那段还没写完的文字上（没有就先建一段）；`text` 是一段写完的文字，换掉那段没写完的；
 * `tool_start` 加一段 `running` 的工具调用；`tool_end` 给它填上结果。每次变化都调用 `onPart`。
 * 不是内置工具、也不是这次任务下发过的连接（MCP）工具的工具调用（模型编出来的名字，runner 会直接回它「没有这个工具」）不记进回复。
 * 连接工具的清单（`JobState.mcpTools`）在下发时定下，`mcp` 改动了连接时随处理函数的结果换成新的（`CallReply.mcpTools`）。
 *
 * 由 server 执行的工具（`routine`、`skill`、`mcp`、`mcp_tool`、`team_memory`）的 `call` 按 `tool` 转给 `HubOptions.calls` 里登记的处理函数，
 * 结果用 `result` 发回；没有登记处理函数的种类回失败。按 `callId` 去重：runner 重连后会把没等到 `result` 的 `call` 再发一遍，
 * 这时不再执行，回的是第一次的结果。各个工具的业务逻辑不在这里，处理函数的表在 `tools.ts`（由 `app.ts` 交给 `createHub`）。
 *
 * 任务结束前，server 的别的模块可以往回复里加段落（`appendPart`）：成果卡片（D2）、凭证卡片（D5）由它们在处理上传和 `call` 时加，
 * runner 不为它们发事件。任务令牌的 HTTP 接口用 `jobByToken` 认出是哪个任务。
 *
 * hub 自己不碰数据库：机器连上、断开、带回 Bot 记忆、回复有变化、任务结束时调用回调，由 `features/machines/persist.service.ts`（机器、Bot 记忆）
 * 和 `features/chats/` 的 `streaming.service.ts`（执行中的回复）、`finish.service.ts`（结束时的回复和任务状态）写库。
 * 回调有两个来源：`createHub` 的 `HubOptions`，和之后用 `listen` 登记的；同一件事每一处都会收到，先登记的先收到。
 * 回调都是同步调用、不等结果，抛出的异常在这里接住并打印，不会让进程退出，也不会让这条 runner 消息的处理中断。
 */
import { createHash, randomBytes, randomUUID } from "node:crypto";
import {
  type CallArgs,
  type Call,
  type CallTool,
  type Hello,
  type Job,
  type JobAttachment,
  type JobEvent,
  type ContextSample,
  type JobMcpTool,
  type JobModel,
  type JobStatus,
  JOB_RECOVERY_TTL_MS,
  PROTOCOL_VERSION,
  REJECT_CODE,
  type ResultImage,
  type RunnerMessage,
  type ServerMessage,
  type Steer,
  isBuiltinTool,
  parseRunnerMessage,
  toolSummaryArgs,
  usesDeviceCopy,
  toolVisibility,
} from "@minibot/protocol";
import type { Owner, Part, ToolName } from "@minibot/protocol/api";
import type { WebSocket } from "ws";
import { AppError } from "#core/errors.ts";
import type { StreamGrant } from "#core/llm/llm.ts";

/** 任务结束时的工具状态。已经派发的设备操作可能已生效，不能将中断显示成未执行。 */
export function interruptedPart(part: Extract<Part, { kind: "tool" }>): Part {
  const device = part.device;
  if (!device) return { ...part, state: "error" };
  const status =
    device.status === "executing"
      ? "unknown"
      : device.status === "preparing" || device.status === "waiting"
        ? "cancelled"
        : device.status;
  return { ...part, state: "error", device: { id: device.id, status } };
}

/**
 * 一次任务在 server 上的状态。`seq` 是已收到的最后一条事件。
 * `partial` 为真表示 `parts` 的最后一段是只由文字增量拼出来、还没写完的文字：它只用于实时显示，不入库（PRD 6.5）。
 * 任务结束后 hub 不再留着这个对象，但 `/api/stream` 里还没结束的模型请求可能稍后才把用量加到 `usage` 上。
 */
export type JobState = {
  id: string;
  machineId: string;
  botId: string;
  sessionId: string;
  /** 独立协作不使用对话的日常会话，也不能继续安排其他任务。 */
  independent?: boolean;
  status: "running" | JobStatus;
  error?: string | undefined;
  parts: Part[];
  partial: boolean;
  retryAt?: number | undefined;
  samples?: ContextSample[];
  usage: { input: number; output: number; cacheRead: number; cacheWrite: number };
  seq: number;
  token: string;
  /** 这次任务能用的连接工具，按交给模型的名字查（D5）。`mcp` 改动了连接后换成新的。 */
  mcpTools: Map<string, JobMcpTool>;
  /** 插话准备途中也可能重连。只有进入模型请求才移除。 */
  pendingInputs?: Map<string, Steer>;
  inputStates?: Map<string, "pending" | "accepted" | "applied">;
};

/**
 * 回复的一次变化，和 `/ws` 上的两种事件一一对应：带 `delta` 的是给第 `index` 段追加文字（`part.delta`），
 * 带 `part` 的是第 `index` 段现在是它（`part`）。
 */
export type PartChange = { index: number; delta: string } | { index: number; part: Part };

/** `startJob` 的参数：除 id 和令牌以外 `job` 消息需要的内容。 */
export type JobInput = Omit<Job, "type" | "jobId" | "token"> & {
  machineId: string;
  model: JobModel;
};

/**
 * 一次 `call` 是从哪里发起的：哪台机器上、哪个 Bot 的哪次任务。`routine` 操作的是 `botId` 名下的例行任务，新建的发到 `jobId`
 * 这个任务所在的对话（PRD R-2）；技能、连接的归属 `bot` 指的也是 `botId`。
 * `sessionId` 不一定是对话的 id：例行任务触发的任务每次用一个新的会话 id。
 */
export type CallSource = {
  jobId: string;
  machineId: string;
  botId: string;
  sessionId: string;
  callId?: string;
  signal?: AbortSignal;
};

/** 执行中的一个任务：在哪台机器上、是哪个 Bot 的、接着哪个会话。 */
export type RunningJob = { id: string; machineId: string; botId: string; sessionId: string };

/** hub 里发生的事的回调，都可以不传。都不等结果，要写库的自己安排，不能抛错。 */
export type HubListener = {
  /**
   * 一台机器的 `hello` 通过了校验、连接登记好之后调用，这时 `isOnline` 已经是真。
   * 同一台机器换了一条新连接时也会调用，这时不会先调用 `onDisconnect`。
   * 这台机器上 runner 不再报告的任务，在调用之前已经标成失败并调用过 `onJobEnd`，所以这时还在 `running()` 里的都是它确实还在执行的。
   */
  onConnect?: (hello: Hello) => void;
  /** 一台机器的连接断开、而且没有新连接接替它时调用。被 `kick` 断开的不调用。 */
  onDisconnect?: (machineId: string) => void;
  /** runner 在 `done` 里带回 Bot 记忆时调用（这次任务改了它才会带）。 */
  onMemory?: (botId: string, memory: string, machineId: string) => void;
  /**
   * runner 为一个这里已经不认识的任务（server 重启过、被 `stopJobs` 停掉的）报 `done` 并带回 Bot 记忆时调用。
   * 由调用方按任务 id 核对当前归属和派发时的记忆版本，过期的补报只确认收到。
   * @param machineId 报 `done` 的那台机器。任务 id 是 runner 报的，调用方要核对这个任务确实是在这台机器上执行的，
   *   不然一台机器能改写别的机器上的 Bot 的记忆
   */
  onLateMemory?: (jobId: string, memory: string, machineId: string) => void;
  /** 执行中的任务的回复有变化时调用，`job.parts` 已经是变化之后的。任务结束之后不再调用。 */
  onPart?: (job: JobState, change: PartChange) => void;
  /** 已更新模型窗口统计或待处理的补充消息。 */
  onContext?: (job: JobState) => void;
  /** 仅转交本任务发出且还没有确认用过的插话回执。 */
  onInput?: (job: JobState, event: Extract<JobEvent, { kind: "input" }>) => void;
  /** Pi 在等待自动重试，或等待后再次收到模型输出。 */
  onRetryChange?: (job: JobState) => void;
  /** 在线任务开始停止时立即撤回审批并中止分派，最终状态仍以 onJobEnd 为准。 */
  onStopping?: (job: JobState) => void;
  /**
   * 任务结束时调用一次，不管是 runner 报的 `done`，还是 `stop`、`stopBot`、`kick`、runner 重启让它结束的。
   * 这时 `job.status` 是结束状态，`job.parts` 是最终内容（还在执行的工具调用已经改成 `error`，并各调用过一次 `onPart`），
   * 任务已经不在 `running()` 里，令牌已经收回。带回的 Bot 记忆在这之后才调用 `onMemory`。
   * @param waitForSave 仅处理 Runner 的 `done` 时提供。同步登记回复的写入，写成功后才允许 Runner 清理本地记录。
   */
  onJobEnd?: (job: JobState, waitForSave?: (saved: Promise<void>) => void) => void;
};

/**
 * 一次 `call` 的处理结果。`content` 是给模型看的内容；`images` 是一起交给模型的图片（MCP 工具的结果）。
 * `routine` 只有 `routine` 工具用：这次创建、修改或删除的那条例行任务，名称是操作之后的（删除的是删除前的），
 * 对话里那条工具调用才能写明是哪一条；查看列表时没有。`skill` 只有 `skill` 工具用：这次改动了哪条技能（D4），
 * hub 在那次工具调用结束时把它填进工具调用的 `skill` 字段。
 */
export type CallReply = {
  content: string;
  /** MCP 服务返回的业务错误也能附带已保存的完整原文。 */
  isError?: true;
  /** 已去掉凭证的公开原文，只交给工作记录，模型收到的是可回读的摘录。 */
  publicOutput?: string;
  images?: ResultImage[];
  deviceFile?: { operationId: string; name: string; size: number; digest: string };
  routine?: { id: string; name: string };
  skill?: SkillChange;
  draft?: NonNullable<Extract<Part, { kind: "tool" }>["draft"]>;
  imDraft?: NonNullable<Extract<Part, { kind: "tool" }>["imDraft"]>;
  /** `mcp` 工具成功改动了一条连接（D5）：填进那次工具调用的 `connection` 字段。 */
  connection?: Extract<Part, { kind: "tool" }>["connection"];
  /** `mcp` 工具改动连接之后这个 Bot 能用的全部连接工具（D5）：换掉这次任务的清单，并随 `result` 发给 runner。 */
  mcpTools?: JobMcpTool[];
};

/** `skill` 工具改动了哪条技能（D4），和工具调用里的 `skill` 字段一样。 */
export type SkillChange = {
  action: "install" | "update" | "move" | "remove";
  name: string;
  owner: Owner;
};

/**
 * 执行 Bot 的一次某种工具调用，返回给模型看的内容。失败时抛 `Error`，`message` 会原样交给模型，所以要写成模型看得懂的原因。
 * `args` 只校验过字段和类型（`@minibot/protocol` 的 `parseRunnerMessage`），内容对不对（cron 是否合法、名称是否存在、
 * 是不是这个 Bot 能操作的）都要在处理函数里检查。同一个 `callId` 只会调用一次。
 */
type CallHandler<T extends CallTool> = (
  source: CallSource,
  args: CallArgs[T],
) => Promise<string | CallReply>;

/** 每种由 server 执行的工具各一个处理函数；没有的种类回失败（「server 还不支持 xx 工具」）。 */
export type CallHandlers = { [T in CallTool]?: CallHandler<T> };

/**
 * 握手鉴权的结果。接受时 `hello` 是核对过的（`host` 以 server 记的为准），之后 hub 和回调都用它；`credential` 是发给新机器的机器凭证，
 * 随 `welcome` 发出。拒绝时 `reason` 写进关闭帧。
 */
export type Admission =
  | { ok: true; hello: Hello; credential?: string }
  | { ok: false; reason: string };

/** 握手鉴权：同步返回的结果立即生效；返回 Promise 时等它，Promise 失败按 server 出错处理（关闭连接但不算拒绝，runner 会重连）。 */
export type Admit = (hello: Hello) => Admission | Promise<Admission>;

// server 自己出了错（查不了数据库）时关闭 runner 连接用的关闭码：1011 是 WebSocket 标准的「服务端内部错误」，runner 会照常重连。
const SERVER_ERROR = 1011;
const RECENT_DONE_LIMIT = 8192;

/** `createHub` 的参数：一组回调，加上由 server 执行的工具的处理函数（`tools.ts` 的 `callHandlers` 建好这张表）。 */
export type HubOptions = HubListener & { calls?: CallHandlers };

type Outcome =
  | {
      ok: true;
      content: string;
      images?: ResultImage[];
      mcpTools?: JobMcpTool[];
      deviceFile?: NonNullable<CallReply["deviceFile"]>;
    }
  | { ok: false; error: string };

const send = (ws: WebSocket, msg: ServerMessage) => ws.send(JSON.stringify(msg));

type RecordedCall = { digest: string; result?: Promise<Outcome> };

// Pi 扩展不能用同名别名绕过内置工具的记录规则。
const isToolName = (job: JobState, name: string): name is ToolName =>
  isBuiltinTool(name) ||
  job.mcpTools.has(name) ||
  (/^pi__[a-zA-Z0-9_.-]{1,128}$/.test(name) && toolVisibility(name) === "public");

// `mcp` 工具调用对上它的 `call`：两边的参数里都有动作和连接的名称（runner 去掉了名称两端的空白）。
function mcpKey(args: unknown): string | undefined {
  const a = (typeof args === "object" && args !== null ? args : {}) as Record<string, unknown>;
  const name = trimmed(a.name);
  return typeof a.action === "string" && name ? `${a.action}\n${name}` : undefined;
}

// 连接和联网工具在工作记录中显示的参数最多存这么多个字符。
const TOOL_ARGS_MAX = 2000;

const LONE_SURROGATE = /[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/g;

/**
 * 把一段外面来的文字变成数据库存得下的：PostgreSQL 的文本存不了 0 字节，jsonb 还存不了不成对的代理字符
 * （工具按字符数截取文字时，可能把一个表情符号切成两半）。存不进去的话整条回复都落不了库。
 * @returns 去掉 0 字节、把不成对的代理字符换成 U+FFFD 之后的文字
 */
export function storable(text: string): string {
  return text.replaceAll("\0", "").replace(LONE_SURROGATE, "\uFFFD");
}

// `routine` 工具调用的参数里和显示有关的部分：动作，和修改、删除时的 id、创建时的名称。参数是模型填的，
// 按 runner 整理参数时的规则（`apps/runner/src/features/routine.ts`）去掉两端空白，查看列表和填错的不记。
type RoutineRef = { action: "create"; name: string } | { action: "update" | "delete"; id: string };

const trimmed = (v: unknown) => (typeof v === "string" && v.trim() ? v.trim() : undefined);

function routineRef(args: unknown): RoutineRef | undefined {
  const a = (typeof args === "object" && args !== null ? args : {}) as Record<string, unknown>;
  const name = trimmed(a.name);
  const id = trimmed(a.id);
  if (a.action === "create" && name) return { action: "create", name };
  if ((a.action === "update" || a.action === "delete") && id) return { action: a.action, id };
  return undefined;
}

// `skill` 工具调用的参数里认得出是哪条技能的部分（D4）：`install` 是文件夹的名字（规则要求它和技能同名），
// `remove`、`move` 是技能的名称。参数是模型填的，按 runner 的写法（`apps/runner/src/features/skill.ts`）取，认不出的不记。
type SkillRef = { action: "install" | "remove" | "move"; name: string };

const folderName = (path: string) =>
  path
    .replace(/[\\/]+$/, "")
    .split(/[\\/]/)
    .pop() ?? "";

function skillRef(args: unknown): SkillRef | undefined {
  const a = (typeof args === "object" && args !== null ? args : {}) as Record<string, unknown>;
  const path = trimmed(a.path);
  const name = trimmed(a.name);
  if (a.action === "install" && path) return { action: "install", name: folderName(path) };
  if ((a.action === "remove" || a.action === "move") && name) return { action: a.action, name };
  return undefined;
}

// 工具调用显示成什么（`Part` 里 `target` 的说明）：bash 是命令，read、write、edit、deliver 是路径，routine 是例行任务的名称
// （没有名称的操作用 id），skill、mcp 是动作加名称（内置参考文件用路径），team_memory 是动作，连接工具是参数的 JSON。
// 参数是模型填的，字段可能缺、类型可能不对。
function toolTarget(tool: ToolName, args: unknown): string {
  const visibility = toolVisibility(tool);
  if (visibility === "private" || usesDeviceCopy(tool, args)) return "";
  if (visibility === "summary") return toolSummaryArgs(tool, args)?.op ?? "";
  // 机器上安装的扩展没有统一的参数格式，不把未知字段中的凭证等内容写进工作记录。
  if (tool.startsWith("pi__")) return "";
  const a = (typeof args === "object" && args !== null ? args : {}) as Record<string, unknown>;
  const pick = (...keys: string[]) =>
    keys.map((key) => a[key]).find((v): v is string => typeof v === "string");
  const joined = (...keys: string[]) =>
    keys
      .map((key) => pick(key))
      .filter(Boolean)
      .join(" ");
  if (tool === "doc") return storable(joined("op", "docId").slice(0, TOOL_ARGS_MAX));
  if (tool === "delegate_task" || tool === "message_bot")
    return storable(joined("bot").slice(0, TOOL_ARGS_MAX));
  if (tool === "skill" && a.action === "reference") return storable(joined("action", "path"));
  // 联网工具只展示查询对象，不保存代理设置等额外参数。
  if (tool === "web_search" || tool === "fetch_content") {
    const key = tool === "web_search" ? "query" : "url";
    const batch = tool === "web_search" ? a.queries : a.urls;
    const terms = Array.isArray(batch) ? batch.map(trimmed).filter(Boolean).join("、") : "";
    return storable((terms || pick(key) || "").slice(0, TOOL_ARGS_MAX));
  }
  if (tool === "read_result") return storable(joined("id", "query").slice(0, TOOL_ARGS_MAX));
  if (tool === "tool_search" || tool === "session_search" || tool === "memory_search")
    return storable(joined("connection", "query").slice(0, TOOL_ARGS_MAX));
  if (tool === "source_check") return storable(joined("claim").slice(0, TOOL_ARGS_MAX));
  if (tool === "get_search_content")
    return storable(joined("responseId", "query", "url").slice(0, TOOL_ARGS_MAX));
  const target =
    tool === "bash"
      ? pick("command")
      : tool === "routine"
        ? pick("name", "id")
        : tool === "skill" && a.action === "install" && typeof a.path === "string"
          ? `install ${folderName(a.path)}`
          : tool === "skill" || tool === "mcp"
            ? joined("action", "name")
            : tool === "team_memory" || tool === "im"
              ? pick("action")
              : tool.startsWith("mcp__")
                ? JSON.stringify(a).slice(0, TOOL_ARGS_MAX)
                : pick("path");
  return storable(target ?? "");
}

/** 在线的 runner 连接与它们上面的任务。 */
export type Hub = ReturnType<typeof createHub>;

/**
 * 创建 hub。
 * @param admit 握手鉴权，每收到一个协议版本对的 `hello` 调用一次。通过之前这条连接上的别的消息都丢掉，也不会被当成这台机器的连接
 */
export function createHub(admit: Admit, options: HubOptions = {}) {
  const handlers: CallHandlers = options.calls ?? {};
  const listeners: HubListener[] = [options];
  const runners = new Map<string, { ws: WebSocket; hello: Hello }>();
  // 只有执行中的任务，结束时删掉。
  const jobs = new Map<string, JobState>();
  const tokens = new Map<string, JobState>();
  const dispatches = new Map<
    string,
    { message: Job; stopping?: boolean; disconnectedAt?: number }
  >();
  // 回执在传输中丢失时，重发的 done 仍要确认，已处理的记忆只收一次。
  const receivedDone = new Map<string, { expires: number; saved: boolean }>();
  // 排队写入期间的重复上报只更新应答连接。与有容量上限的历史回执分开，以免写入中途被淘汰。
  const pendingDone = new Map<string, WebSocket>();

  function rememberDone(key: string, saved: boolean) {
    const now = Date.now();
    for (const [oldKey, receipt] of receivedDone) {
      if (receipt.expires > now && receivedDone.size < RECENT_DONE_LIMIT) break;
      receivedDone.delete(oldKey);
    }
    receivedDone.set(key, { expires: now + JOB_RECOVERY_TTL_MS, saved });
  }
  // 执行中的任务已经收到的调用：任务 id → `callId` → 结果。任务结束时整个删掉。
  const calls = new Map<string, Map<string, RecordedCall>>();
  // 设备由业务层按持久化的操作号去重。重连时必须重新检查身份，不在通用缓存中保留个人数据。
  const deviceCalls = new Map<
    string,
    Map<string, { digest: string; controller: AbortController }>
  >();
  function cancelDeviceCalls(jobId: string) {
    for (const entry of deviceCalls.get(jobId)?.values() ?? []) entry.controller.abort();
  }
  // 执行中的任务里 `routine` 工具调用的参数（工具调用 id → 参数），和 `routine` 调用成功后知道的例行任务名称
  // （例行任务 id → 名称）。runner 先拿到 `result` 再报 `tool_end`，所以 `tool_end` 时名称已经在这里了。
  // `call` 里的 `callId` 和工具调用的 id 不是一回事，只能这样经例行任务的 id 对上。任务结束时整个删掉。
  const routineRefs = new Map<string, Map<string, RoutineRef>>();
  const routineNames = new Map<string, Map<string, string>>();
  // `skill` 工具调用认出的技能（工具调用 id → 技能），和 `skill` 调用成功后报上来、还没对上工具调用的改动（D4）。
  // 和 `routine` 一样是先有 `result` 后有 `tool_end`：`install` 按文件夹名、`remove` 和 `move` 按名称对上。任务结束时整个删掉。
  const drafts = new WeakMap<JobState, Map<string, NonNullable<CallReply["draft"]>>>();
  const imDrafts = new WeakMap<JobState, Map<string, NonNullable<CallReply["imDraft"]>>>();
  const skillRefs = new Map<string, Map<string, SkillRef>>();
  const skillChanges = new Map<string, SkillChange[]>();
  // `mcp` 工具调用的参数（工具调用 id → `mcpKey`），和 `call` 成功改动了连接后的结果（`mcpKey` → `connection` 字段）。对法同上。
  const mcpRefs = new Map<string, Map<string, string>>();
  const chunks = new WeakMap<JobState, Map<string, string[]>>();
  const originalResults = new Map<string, Map<string, { name: string; output: string }>>();
  const mcpChanges = new Map<string, Map<string, NonNullable<CallReply["connection"]>>>();

  // 调用每一处登记的回调。异常只打印：它们发生在 WebSocket 的事件回调里，抛出去会让整个进程退出。
  function notify(call: (listener: HubListener) => void) {
    for (const listener of listeners)
      try {
        call(listener);
      } catch (error) {
        console.error("hub 的回调出错：", error);
      }
  }

  const changed = (job: JobState, change: PartChange) =>
    notify((listener) => listener.onPart?.(job, change));

  // 末尾那段没写完的文字不会再有增量了：有内容的留下并算作写完，只有空白的删掉（后面的一段会占用它的位置）。
  function closeText(job: JobState) {
    if (!job.partial) return;
    job.partial = false;
    const index = job.parts.length - 1;
    const last = job.parts[index];
    if (last?.kind !== "text") return;
    if (last.text.trim() === "") return void job.parts.pop();
    const part: Part = { kind: "text", text: storable(last.text) };
    job.parts[index] = part;
    changed(job, { index, part });
  }

  // 取出和这次 `skill` 工具调用对得上的那条改动：`install` 对 `install` 或 `update`（覆盖），别的对同一个动作；名称要一样。
  function takeSkillChange(jobId: string, ref: SkillRef | undefined): SkillChange | undefined {
    const changes = skillChanges.get(jobId);
    if (!ref || !changes) return undefined;
    const index = changes.findIndex(
      (c) =>
        c.name === ref.name &&
        (ref.action === "install"
          ? c.action === "install" || c.action === "update"
          : c.action === ref.action),
    );
    return index < 0 ? undefined : changes.splice(index, 1)[0];
  }

  function onEvent(job: JobState, event: JobEvent) {
    if (event.kind === "context") {
      const samples = (job.samples ??= []);
      samples.push(event.sample);
      if (samples.length > 128) samples.shift();
      notify((listener) => listener.onContext?.(job));
      return;
    }
    if (event.kind === "input") {
      if (!job.pendingInputs?.has(event.messageId)) return;
      job.inputStates?.set(event.messageId, event.state);
      if (event.state === "applied") job.pendingInputs.delete(event.messageId);
      notify((listener) => listener.onInput?.(job, event));
      return;
    }
    if (event.kind === "tool_chunk") {
      const part = job.parts.find((p) => p.kind === "tool" && p.id === event.id);
      if (
        part?.kind !== "tool" ||
        part.state !== "running" ||
        toolVisibility(part.tool) !== "public" ||
        usesDeviceCopy(part.tool, part.target)
      )
        return;
      const map = chunks.get(job) ?? new Map<string, string[]>();
      const output = event.index === 0 ? [] : map.get(event.id);
      if (!output || event.index !== output.length || event.index >= 32) return;
      output.push(event.output);
      map.set(event.id, output);
      chunks.set(job, map);
      return;
    }
    const retryAt = event.kind === "text" && !event.text ? event.retryAt : undefined;
    if (retryAt !== undefined && retryAt === job.retryAt) return;
    if (job.retryAt !== retryAt) {
      job.retryAt = retryAt;
      notify((listener) => listener.onRetryChange?.(job));
    }
    if (event.kind === "delta") {
      if (!job.partial) job.parts.push({ kind: "text", text: "" });
      job.partial = true;
      const index = job.parts.length - 1;
      const last = job.parts[index];
      // 增量可能正好断在一个字符中间，这里只去掉 0 字节；这段文字写完时会被 `text` 事件整段换掉。
      const delta = event.text.replaceAll("\0", "");
      // 换一个新对象，不改原来的：`parts` 里的每一段交出去之后都不再变，别处拿着的旧内容可以放心读。
      if (last?.kind === "text") job.parts[index] = { kind: "text", text: last.text + delta };
      changed(job, { index, delta });
    } else if (event.kind === "text") {
      const part: Part = { kind: "text", text: storable(event.text) };
      const index = job.partial ? job.parts.length - 1 : job.parts.length;
      if (retryAt !== undefined) {
        // 直接替换被撤回的增量，后续正文从下一段开始。
        const retry: Part = { kind: "retry", mode: "auto", retryAt };
        job.parts[index] = retry;
        job.partial = false;
        changed(job, { index, part: retry });
        return;
      }
      if (event.text === "") {
        if (!job.partial) return;
        // 网页用空文字覆盖已显示的增量。下一段复用这个位置，入库时不留空段。
        job.parts.pop();
      } else job.parts[index] = part;
      job.partial = false;
      changed(job, { index, part });
    } else if (event.kind === "tool_start") {
      closeText(job);
      if (!event.id || storable(event.id) !== event.id) return;
      const index = job.parts.findIndex((p) => p.kind === "tool" && p.id === event.id);
      const existing = job.parts[index];
      if (existing?.kind === "tool") {
        // 同一编号的工具身份有冲突时，结束事件已无法归属。停止更新该步骤，避免把私有结果当成公开结果。
        if (existing.state === "running" && existing.tool !== event.name) {
          const part = interruptedPart(existing);
          job.parts[index] = part;
          changed(job, { index, part });
        }
        return;
      }
      if (!isToolName(job, event.name)) return;
      if (event.name === "computer" && dispatches.get(job.id)?.message.computer !== true) return;
      const key = event.name === "mcp" ? mcpKey(event.args) : undefined;
      if (key) {
        const refs = mcpRefs.get(job.id) ?? new Map<string, string>();
        mcpRefs.set(job.id, refs);
        refs.set(event.id, key);
      }
      const tool = job.mcpTools.get(event.name);
      const ref = event.name === "routine" ? routineRef(event.args) : undefined;
      if (ref) {
        const refs = routineRefs.get(job.id) ?? new Map<string, RoutineRef>();
        routineRefs.set(job.id, refs);
        refs.set(event.id, ref);
      }
      const skill = event.name === "skill" ? skillRef(event.args) : undefined;
      if (skill) {
        const refs = skillRefs.get(job.id) ?? new Map<string, SkillRef>();
        skillRefs.set(job.id, refs);
        refs.set(event.id, skill);
      }
      const part: Part = {
        kind: "tool",
        id: event.id,
        tool: event.name,
        target: toolTarget(event.name, event.args),
        ...(tool && {
          mcp: { connectionId: tool.connectionId, connection: tool.connection, tool: tool.tool },
        }),
        state: "running",
      };
      job.parts.push(part);
      changed(job, { index: job.parts.length - 1, part });
    } else {
      const index = job.parts.findIndex((p) => p.kind === "tool" && p.id === event.id);
      const started = job.parts[index];
      if (started?.kind !== "tool" || started.state !== "running") return;
      const ref = routineRefs.get(job.id)?.get(event.id);
      routineRefs.get(job.id)?.delete(event.id);
      // 创建时 id 是 server 生成的，参数里没有，名称就用参数里的（server 不改写名称，只检查）。
      const name =
        ref?.action === "create" ? ref.name : ref && routineNames.get(job.id)?.get(ref.id);
      const draft =
        started.tool === "skill" && event.ok ? drafts.get(job)?.get(event.id) : undefined;
      drafts.get(job)?.delete(event.id);
      const imDraft =
        started.tool === "im" && started.target === "draft" && event.ok
          ? imDrafts.get(job)?.get(event.id)
          : undefined;
      imDrafts.get(job)?.delete(event.id);
      const skill = event.ok
        ? takeSkillChange(job.id, skillRefs.get(job.id)?.get(event.id))
        : undefined;
      skillRefs.get(job.id)?.delete(event.id);
      const key = mcpRefs.get(job.id)?.get(event.id);
      mcpRefs.get(job.id)?.delete(event.id);
      const connection = key ? mcpChanges.get(job.id)?.get(key) : undefined;
      if (key) mcpChanges.get(job.id)?.delete(key);
      const original = originalResults.get(job.id)?.get(event.id);
      const prefix = chunks.get(job)?.get(event.id)?.join("") ?? "";
      chunks.get(job)?.delete(event.id);
      originalResults.get(job.id)?.delete(event.id);
      const publicOutput =
        toolVisibility(started.tool) === "public" && !usesDeviceCopy(started.tool, started.target);
      const part: Part = {
        ...started,
        state: event.ok ? "ok" : "error",
        ...(publicOutput && {
          output: storable(
            original?.name === started.tool ? original.output : prefix + event.output,
          ),
        }),
        ...(event.ok && ref && name && { routine: { action: ref.action, name: storable(name) } }),
        ...(draft && { draft }),
        ...(imDraft && { imDraft }),
        ...(skill && { skill: { ...skill, name: storable(skill.name) } }),
        ...(event.ok && connection && { connection }),
      };
      job.parts[index] = part;
      changed(job, { index, part });
    }
  }

  function finish(
    job: JobState,
    status: JobStatus,
    error?: string,
    waitForSave?: (saved: Promise<void>) => void,
  ) {
    if (status === "succeeded" && job.pendingInputs?.size) {
      status = "partial";
      error = `有 ${job.pendingInputs.size} 条补充消息未确认送达。请在下次对话中核对。`;
    }
    job.status = status;
    job.error = error;
    jobs.delete(job.id);
    tokens.delete(job.token);
    dispatches.delete(job.id);
    calls.delete(job.id);
    cancelDeviceCalls(job.id);
    deviceCalls.delete(job.id);
    routineRefs.delete(job.id);
    routineNames.delete(job.id);
    skillRefs.delete(job.id);
    skillChanges.delete(job.id);
    mcpRefs.delete(job.id);
    mcpChanges.delete(job.id);
    originalResults.delete(job.id);
    closeText(job);
    job.parts.forEach((part, index) => {
      if (part.kind !== "tool" || part.state !== "running") return;
      const ended = interruptedPart(part);
      job.parts[index] = ended;
      changed(job, { index, part: ended });
    });
    notify((listener) => listener.onJobEnd?.(job, waitForSave));
  }

  // 收到 `hello` 时调用。`onAccepted` 在接受之后调用，交出核对过的 `hello`；拒绝或出错时连接已经关掉，不调用它。
  function onHello(ws: WebSocket, hello: Hello, onAccepted: (hello: Hello) => void) {
    if (hello.protocol !== PROTOCOL_VERSION)
      return ws.close(
        REJECT_CODE,
        `协议版本不同：server ${PROTOCOL_VERSION}，runner ${hello.protocol}，请升级到配套版本`,
      );
    const settle = (admission: Admission) => {
      if (!admission.ok) {
        console.log(`拒绝 runner ${hello.name}（${hello.machineId}）：${admission.reason}`);
        return ws.close(REJECT_CODE, admission.reason);
      }
      // 等鉴权的时候对方已经断开了。
      if (ws.readyState !== ws.OPEN) return;
      onAccepted(admission.hello);
      accept(ws, admission.hello, admission.credential);
    };
    let admission: Admission | Promise<Admission>;
    try {
      admission = admit(hello);
    } catch (error) {
      admission = Promise.reject(error);
    }
    if (!(admission instanceof Promise)) return settle(admission);
    admission.then(settle, (error: unknown) => {
      console.error(`runner ${hello.machineId} 握手时鉴权出错：`, error);
      ws.close(SERVER_ERROR, "server 出错，稍后重连");
    });
  }

  function accept(ws: WebSocket, hello: Hello, credential: string | undefined) {
    // 先登记新连接再关旧的：旧连接的 close 回调看到自己已经被接替，就不会当成这台机器断开了。
    const previous = runners.get(hello.machineId);
    runners.set(hello.machineId, { ws, hello });
    previous?.ws.close(REJECT_CODE, "同一台机器有了新的连接");
    const running = new Set(hello.running);
    const acked = new Map<string, number>();
    for (const id of running) {
      const job = jobs.get(id);
      acked.set(id, job?.machineId === hello.machineId ? job.seq : 0);
      const dispatch = dispatches.get(id);
      if (job?.machineId === hello.machineId && dispatch) delete dispatch.disconnectedAt;
    }
    const resume: Job[] = [];
    const late: string[] = [];
    const offered = new Set<string>();
    const now = Date.now();
    for (const { jobId, seq, done } of hello.recovering ?? []) {
      if (hello.credential === undefined || running.has(jobId) || offered.has(jobId)) continue;
      offered.add(jobId);
      const job = jobs.get(jobId);
      if (!job) {
        if (done) late.push(jobId);
        continue;
      }
      if (job.machineId !== hello.machineId) continue;
      const dispatch = dispatches.get(jobId);
      if (dispatch?.stopping) {
        if (done) late.push(jobId);
        continue;
      }
      if (
        !dispatch ||
        seq < job.seq ||
        now - (dispatch.disconnectedAt ?? now) >= JOB_RECOVERY_TTL_MS
      )
        continue;
      delete dispatch.disconnectedAt;
      running.add(jobId);
      acked.set(jobId, job.seq);
      resume.push(dispatch.message);
    }
    send(ws, {
      type: "welcome",
      acked: Object.fromEntries(acked),
      ...(credential !== undefined && { credential }),
      ...(hello.recovering && { recovery: { resume: resume.map((job) => job.jobId), late } }),
    });
    // runner 还留着、这里已经没有的任务：server 重启过，或者任务在它断线期间被停止了。让它停下来；它随后补发的 `done` 只回 `ack`。
    for (const id of hello.running) {
      // Runner 在确认前仍会把已结束的任务放在 running 里。它会重发 done，不必要求停止。
      if (pendingDone.has(JSON.stringify([hello.machineId, id]))) continue;
      if (jobs.get(id)?.machineId !== hello.machineId || dispatches.get(id)?.stopping)
        send(ws, { type: "abort", jobId: id });
    }
    // runner 不再报告的任务，说明 runner 进程重启过，任务已经中断。`finish` 会从 `jobs` 里删掉它，Map 允许边遍历边删。
    for (const job of jobs.values())
      if (job.machineId === hello.machineId && !running.has(job.id)) {
        if (dispatches.get(job.id)?.stopping) finish(job, "cancelled");
        else finish(job, "failed", "runner 重启，任务中断");
      }
    for (const job of resume) send(ws, job);
    for (const id of running) {
      const job = jobs.get(id);
      if (job?.machineId !== hello.machineId || dispatches.get(id)?.stopping) continue;
      for (const input of job.pendingInputs?.values() ?? []) send(ws, input);
    }
    notify((listener) => listener.onConnect?.(hello));
    console.log(`runner 已连接：${hello.name}（${hello.machineId}）`);
  }

  // 按 `tool` 取处理函数。`Call` 是按 `tool` 区分的联合类型，取出来的处理函数和参数一定对得上，但 TypeScript 推不出这一点。
  function handlerOf(msg: Call): ((source: CallSource) => Promise<string | CallReply>) | undefined {
    const handler = handlers[msg.tool] as CallHandler<typeof msg.tool> | undefined;
    return handler && ((source) => handler(source, msg.args as never));
  }

  async function onCall(ws: WebSocket, machineId: string, msg: Call) {
    const job = jobs.get(msg.jobId);
    const handle = handlerOf(msg);
    let outcome: Promise<Outcome> | Outcome | undefined;
    // 只认这条连接所在机器上执行中的任务：任务结束后不能再调用，别的机器也不能冒用任务 id。
    if (!job || job.machineId !== machineId)
      outcome = { ok: false, error: `任务已经结束或不存在，不能再调用 ${msg.tool}` };
    else if (dispatches.get(job.id)?.stopping)
      outcome = { ok: false, error: "任务正在停止，不能再调用工具" };
    else if (!handle) outcome = { ok: false, error: `server 还不支持 ${msg.tool} 工具` };
    else if (
      job.independent &&
      (msg.tool === "routine" ||
        msg.tool === "message_bot" ||
        msg.tool === "delegate_task" ||
        msg.tool === "team_brief" ||
        msg.tool === "im" ||
        msg.tool === "device")
    )
      outcome = { ok: false, error: "协作任务只能处理本次交接" };
    else if (msg.tool === "im" && !dispatches.get(job.id)?.message.im)
      outcome = { ok: false, error: "当前任务没有聊天软件发送权限" };
    else if (msg.tool === "device") {
      const dispatch = dispatches.get(job.id);
      const computer =
        msg.args.action === "list"
          ? msg.args.capability === "computer"
          : msg.args.operation.action === "computer";
      if (
        !dispatch?.message.devices ||
        dispatch.stopping ||
        calls.get(job.id)?.has(msg.callId) ||
        (computer && dispatch.message.computer !== true)
      )
        return send(ws, {
          type: "result",
          callId: msg.callId,
          ok: false,
          error: "当前任务没有设备权限",
        });
      const active =
        deviceCalls.get(job.id) ??
        new Map<string, { digest: string; controller: AbortController }>();
      deviceCalls.set(job.id, active);
      const digest = createHash("sha256").update(JSON.stringify(msg.args)).digest("hex");
      const entry = active.get(msg.callId) ?? { digest, controller: new AbortController() };
      if (entry.digest !== digest || entry.controller.signal.aborted)
        return send(ws, {
          type: "result",
          callId: msg.callId,
          ok: false,
          error: "设备调用已取消或内容已变更",
        });
      active.set(msg.callId, entry);
      try {
        const reply = await handle({
          jobId: job.id,
          machineId,
          botId: job.botId,
          sessionId: job.sessionId,
          callId: msg.callId,
          signal: entry.controller.signal,
        });
        outcome =
          typeof reply === "string"
            ? { ok: true, content: reply }
            : {
                ok: true,
                content: reply.content,
                ...(reply.deviceFile && { deviceFile: reply.deviceFile }),
              };
      } catch (error) {
        outcome = {
          ok: false,
          error:
            error instanceof AppError
              ? error.message
              : "设备操作无法核实，请查看操作记录，切勿自动重试",
        };
      }
      if (
        runners.get(machineId)?.ws !== ws ||
        jobs.get(job.id) !== job ||
        entry.controller.signal.aborted
      )
        return;
    } else if (deviceCalls.get(job.id)?.has(msg.callId))
      outcome = { ok: false, error: "调用编号已用于设备操作" };
    else {
      const seen = calls.get(job.id) ?? new Map<string, RecordedCall>();
      calls.set(job.id, seen);
      // 重连只应重发原包。相同编号换过目标或正文时不能直接交回上一次的成功回执。
      const digest = createHash("sha256")
        .update(JSON.stringify([msg.tool, msg.args]))
        .digest("hex");
      const prior = seen.get(msg.callId);
      if (prior && prior.digest !== digest)
        outcome = { ok: false, error: "调用编号已用于其他内容" };
      else outcome = prior?.result;
      if (!outcome && msg.tool === "im" && msg.args.action === "draft") {
        const { toolCallId } = msg.args;
        const part = job.parts.find((p) => p.kind === "tool" && p.id === toolCallId);
        if (
          part?.kind !== "tool" ||
          part.tool !== "im" ||
          part.target !== "draft" ||
          part.state !== "running"
        )
          outcome = { ok: false, error: "找不到正在起草的聊天软件工具步骤" };
      }
      if (!outcome) {
        const { id: jobId, botId, sessionId } = job;
        // 放在 async 函数里调用，处理函数同步抛出的错误也变成失败的结果，不会让进程退出。
        outcome = (async () =>
          handle({
            jobId,
            machineId,
            botId,
            sessionId,
            ...(msg.tool === "im" && { callId: msg.callId }),
          }))().then(
          (reply): Outcome => {
            if (typeof reply === "string") return { ok: true, content: reply };
            // 任务可能已经结束（处理函数还没返回时被停止），这时不再记。
            if (reply.routine && jobs.has(jobId)) {
              const names = routineNames.get(jobId) ?? new Map<string, string>();
              routineNames.set(jobId, names);
              names.set(reply.routine.id, reply.routine.name);
            }
            if (reply.draft && msg.tool === "skill" && msg.args.action === "draft") {
              const pending = drafts.get(job) ?? new Map();
              pending.set(msg.args.toolCallId, reply.draft);
              drafts.set(job, pending);
            }
            if (reply.imDraft && msg.tool === "im" && msg.args.action === "draft") {
              const pending = imDrafts.get(job) ?? new Map();
              pending.set(msg.args.toolCallId, reply.imDraft);
              imDrafts.set(job, pending);
            }
            if (reply.skill && jobs.has(jobId)) {
              const changes = skillChanges.get(jobId) ?? [];
              skillChanges.set(jobId, changes);
              changes.push(reply.skill);
            }
            const live = jobs.get(jobId);
            const key = msg.tool === "mcp" ? mcpKey(msg.args) : undefined;
            if (live && key && reply.connection) {
              const changes = mcpChanges.get(jobId) ?? new Map();
              mcpChanges.set(jobId, changes);
              changes.set(key, reply.connection);
            }
            if (live && reply.publicOutput && msg.tool === "mcp_tool" && msg.args.toolCallId) {
              const outputs = originalResults.get(jobId) ?? new Map();
              outputs.set(msg.args.toolCallId, { name: msg.args.name, output: reply.publicOutput });
              originalResults.set(jobId, outputs);
            }
            if (reply.isError) return { ok: false, error: reply.content };
            if (live && reply.mcpTools)
              live.mcpTools = new Map(reply.mcpTools.map((tool) => [tool.name, tool]));
            return {
              ok: true,
              content: reply.content,
              ...(reply.images?.length && { images: reply.images }),
              ...(reply.mcpTools && { mcpTools: reply.mcpTools }),
            };
          },
          (error: unknown): Outcome => ({
            ok: false,
            error: error instanceof Error ? error.message : String(error),
          }),
        );
        const entry: RecordedCall = { digest, result: outcome };
        seen.set(msg.callId, entry);
        // 读取期间合并重发，完成后只留参数摘要。断线期间成员可能离群，业务接入也可能被撤回。
        if (
          msg.tool === "source_read" ||
          msg.tool === "team_brief" ||
          msg.tool === "session_search"
        ) {
          outcome = await outcome;
          delete entry.result;
        }
      }
    }
    // 回在收到这条 `call` 的连接上。等结果的时候 runner 换了连接也不要紧：它会在新连接上重发，那一条再回一次。
    send(ws, { type: "result", callId: msg.callId, ...(await outcome) });
  }

  function onMessage(ws: WebSocket, machineId: string, msg: RunnerMessage) {
    if (msg.type === "hello") return;
    if (msg.type === "call") return void onCall(ws, machineId, msg);
    // 只认这条连接所在机器上的任务，别的机器上的当作不认识：任务 id 是 runner 报的，不能让一台机器改写、结束别的机器上的任务。
    const found = jobs.get(msg.jobId);
    const job = found?.machineId === machineId ? found : undefined;
    if (msg.type === "call.cancel") {
      if (job) deviceCalls.get(job.id)?.get(msg.callId)?.controller.abort();
      return;
    }
    if (msg.type === "done") {
      const { jobId, memory } = msg;
      const key = JSON.stringify([machineId, jobId]);
      if (pendingDone.has(key)) {
        pendingDone.set(key, ws);
        return;
      }
      const previous = receivedDone.get(key);
      if (!job && previous && previous.expires > Date.now()) {
        if (previous.saved) send(ws, { type: "ack", jobId });
        return;
      }
      // server 重启或主动停止后可能只剩迟到的记忆；保留原有核对流程。
      if (!job) {
        if (!found) rememberDone(key, true);
        if (memory !== undefined) notify((l) => l.onLateMemory?.(jobId, memory, machineId));
      } else {
        const writes: Promise<void>[] = [];
        job.seq = msg.seq;
        finish(job, msg.status, msg.error, (saved) => writes.push(saved));
        if (memory !== undefined) notify((l) => l.onMemory?.(job.botId, memory, machineId));
        if (writes.length) {
          pendingDone.set(key, ws);
          const complete = (saved: boolean) => {
            const current = pendingDone.get(key);
            pendingDone.delete(key);
            rememberDone(key, saved);
            if (
              saved &&
              current &&
              runners.get(machineId)?.ws === current &&
              current.readyState === current.OPEN
            )
              send(current, { type: "ack", jobId });
          };
          // 写入队列负责记录错误。连失败状态都没有写入时，保留 Runner 的记录。
          void Promise.all(writes)
            .then(
              () => complete(true),
              () => complete(false),
            )
            .catch((error: unknown) => console.error("发送任务回执失败：", error));
          return;
        }
        rememberDone(key, true);
      }
      return send(ws, { type: "ack", jobId });
    }
    if (!job || msg.seq <= job.seq) return;
    job.seq = msg.seq;
    onEvent(job, msg.event);
  }

  return {
    /**
     * 接管一条刚建立的 runner 连接。第一条消息必须是合法的 `hello`，否则关闭连接；之后等握手鉴权，通过之前收到的消息丢掉
     * （runner 收到 `welcome` 之前不发别的）。之后的非法消息直接丢掉。
     */
    attach(ws: WebSocket) {
      let greeted = false;
      let accepted: Hello | undefined;
      ws.on("message", (data) => {
        const msg = parseRunnerMessage(String(data));
        if (!greeted) {
          if (msg?.type !== "hello") return ws.close(REJECT_CODE, "第一条消息必须是 hello");
          greeted = true;
          return onHello(ws, msg, (hello) => void (accepted = hello));
        }
        if (msg && accepted && runners.get(accepted.machineId)?.ws === ws)
          onMessage(ws, accepted.machineId, msg);
      });
      ws.on("close", () => {
        // 没通过鉴权的、被新连接接替的、被 `kick` 的连接，这时都不在 `runners` 里。
        if (!accepted || runners.get(accepted.machineId)?.ws !== ws) return;
        const { machineId } = accepted;
        runners.delete(machineId);
        const now = Date.now();
        for (const job of jobs.values()) {
          const dispatch = dispatches.get(job.id);
          if (job.machineId === machineId && dispatch) dispatch.disconnectedAt ??= now;
        }
        notify((listener) => listener.onDisconnect?.(machineId));
      });
      // 连接出错（对方发了不合规的帧、网络中断）之后 ws 会接着触发 close，这里只需要有人接住 error：
      // 没有监听函数的 error 事件会变成未捕获的异常，让进程退出。
      ws.on("error", () => {});
    },

    /** 再登记一组回调，之后发生的事它也会收到。`createHub` 之后才建好的模块（对话这个功能的 `streaming.service.ts`、附件）用它。 */
    listen(listener: HubListener): void {
      listeners.push(listener);
    },

    /** 在线的机器。 */
    machines: () => [...runners.values()].map((r) => r.hello),

    /** 这台机器现在有没有连接。机器是否在线只看这里，数据库里不存。 */
    isOnline: (machineId: string): boolean => runners.has(machineId),

    /** 执行中的全部任务。机器断线期间，它上面没结束的任务仍然算执行中（网页上显示成失联）。 */
    running: (): RunningJob[] =>
      [...jobs.values()].map(({ id, machineId, botId, sessionId }) => ({
        id,
        machineId,
        botId,
        sessionId,
      })),

    /**
     * 停掉一个 Bot 执行中的全部任务，删除 Bot 之前调用。机器在线的发 `abort`；不管在不在线，任务都立即标成已停止、
     * 收回任务令牌，不等 runner 的 `done`：机器离线时 `abort` 发不过去，但令牌失效后它的模型请求会被拒绝，任务也就停了。
     */
    stopBot(botId: string): void {
      for (const job of jobs.values()) {
        if (job.botId !== botId) continue;
        const runner = runners.get(job.machineId);
        if (runner) send(runner.ws, { type: "abort", jobId: job.id });
        finish(job, "cancelled");
      }
    },

    /**
     * 停掉指定的几个任务，删除群聊之前调用。和 `stopBot` 一样：机器在线的发 `abort`，任务立即标成已停止、收回令牌，
     * 不等 runner 的 `done`。已经结束或不认识的 id 跳过。
     */
    stopJobs(jobIds: readonly string[]): void {
      for (const id of jobIds) {
        const job = jobs.get(id);
        if (!job) continue;
        const runner = runners.get(job.machineId);
        if (runner) send(runner.ws, { type: "abort", jobId: job.id });
        finish(job, "cancelled");
      }
    },

    /**
     * 拒绝一台机器，移除机器时调用：它上面执行中的任务标成失败，连接用 `REJECT_CODE` 关闭（runner 收到后退出，不重连），
     * 不调用 `onDisconnect`。机器不在线时只处理任务。之后它能不能再连上由握手鉴权决定（移除机器会删掉它的凭证）。
     * @param reason 写给那台机器上的人看的原因，会出现在 runner 的日志里
     */
    kick(machineId: string, reason: string): void {
      for (const job of jobs.values())
        if (job.machineId === machineId) finish(job, "failed", reason);
      const runner = runners.get(machineId);
      runners.delete(machineId);
      runner?.ws.close(REJECT_CODE, reason);
    },

    /**
     * 把任务下发给它所在的机器。
     * @param id 任务 id，不传就新生成一个。调用方要先用这个 id 写库时自己生成再传进来
     * @returns 任务 id；机器不在线时返回 `undefined`，不创建任务
     */
    startJob(input: JobInput, id: string = randomUUID()): string | undefined {
      const runner = runners.get(input.machineId);
      if (!runner) return undefined;
      const { machineId, ...rest } = input;
      const job: JobState = {
        id,
        machineId,
        botId: input.bot.id,
        sessionId: input.sessionId,
        ...(input.independent && { independent: true }),
        status: "running",
        parts: [],
        partial: false,
        usage: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
        seq: 0,
        token: randomBytes(24).toString("base64url"),
        mcpTools: new Map(input.mcpTools.map((tool) => [tool.name, tool])),
      };
      jobs.set(job.id, job);
      tokens.set(job.token, job);
      const message: Job = { type: "job", jobId: job.id, token: job.token, ...rest };
      dispatches.set(job.id, { message });
      send(runner.ws, message);
      return job.id;
    },

    /**
     * 插话：把 `text` 作为用户消息交给执行中的任务。
     * @param attachments 这条插话的消息里的附件（D7），runner 下载后在插话后面写明路径；没有时不带这个字段
     * @returns 是否发出去了；任务不存在、已结束或机器不在线时是 `false`，什么都不做
     */
    steer(
      jobId: string,
      text: string,
      attachments: readonly JobAttachment[] = [],
      skillCommand?: string,
      messageId?: string,
    ): boolean {
      const job = jobs.get(jobId);
      const runner = job && runners.get(job.machineId);
      if (!runner || !job || dispatches.get(job.id)?.stopping) return false;
      const input: Steer = {
        type: "steer",
        jobId,
        text,
        ...(messageId && { messageId }),
        ...(skillCommand && { skillCommand }),
        ...(attachments.length > 0 && { attachments: [...attachments] }),
      };
      if (messageId) {
        if (job.inputStates?.has(messageId)) return true;
        (job.pendingInputs ??= new Map()).set(messageId, input);
        (job.inputStates ??= new Map()).set(messageId, "pending");
        notify((listener) => listener.onContext?.(job));
      }
      send(runner.ws, input);
      return true;
    },

    /**
     * 停止一个任务。机器在线时发 `abort`，任务等 runner 报 `done` 才结束（一般是 `cancelled`；恰好已经做完的话是它报的状态），
     * 这样停下来之前输出的内容都收得到。机器不在线时发不过去，任务立即标成已停止、收回令牌；它重连后会被要求停下。
     * @returns 任务是否还在执行；不存在或已经结束时是 `false`，什么都不做
     */
    stop(jobId: string): boolean {
      const job = jobs.get(jobId);
      if (!job) return false;
      const runner = runners.get(job.machineId);
      if (runner) {
        const dispatch = dispatches.get(jobId);
        if (dispatch && !dispatch.stopping) {
          dispatch.stopping = true;
          notify((listener) => listener.onStopping?.(job));
        }
        cancelDeviceCalls(jobId);
        send(runner.ws, { type: "abort", jobId });
      } else finish(job, "cancelled");
      return true;
    },

    /**
     * 查一个执行中的任务；不存在或已经结束时返回 `undefined`。返回的对象会随着事件到来继续变化：
     * `parts` 这个数组会增减、换掉其中的某一段，但已经放进去的每一段对象本身不再改，所以 `[...job.parts]` 就是一份不会再变的内容。
     */
    job: (id: string): JobState | undefined => jobs.get(id),
    /** 停止请求到达即为假，调用方不能再发起分派或传出设备结果。 */
    acceptsWork: (id: string) => jobs.has(id) && !dispatches.get(id)?.stopping,

    /**
     * 往执行中任务的回复末尾加一段（D2 的成果卡片、D5 的凭证卡片），并像别的变化一样调用 `onPart`。
     * 同一回复里重复交付同一份在线文档或同一份历史报告，沿用已有卡片。末尾那段还没写完的文字先算作写完。调用时那次工具调用（`deliver`、`mcp`）还在执行，一般就紧跟在它后面；
     * 模型同时调了几个工具时可能隔着别的工具调用。
     * @returns 加上之后这一段的下标；任务不存在或已经结束时返回 `undefined`，什么都不做（调用方自己把它写进已入库的消息）
     */
    appendPart(jobId: string, part: Part): number | undefined {
      const job = jobs.get(jobId);
      if (!job) return undefined;
      if (part.kind === "doc") {
        const existing = job.parts.findIndex(
          (p) => p.kind === "doc" && p.docId === part.docId && p.seq === part.seq,
        );
        if (existing !== -1) return existing;
      }
      closeText(job);
      job.parts.push(part);
      const index = job.parts.length - 1;
      changed(job, { index, part });
      return index;
    },

    /**
     * 换掉执行中任务的回复里的第 `index` 段（D5：凭证卡片的状态变了），并像别的变化一样调用 `onPart`。
     * @returns 换上了没有；任务不存在、已经结束、没有这一段时是 `false`，什么都不做（调用方自己改已入库的消息）
     */
    replacePart(jobId: string, index: number, part: Part): boolean {
      const job = jobs.get(jobId);
      if (!job || index < 0 || index >= job.parts.length) return false;
      job.parts[index] = part;
      changed(job, { index, part });
      return true;
    },

    /**
     * 任务令牌的 HTTP 接口（`@minibot/protocol` 里的 `DELIVER_PATH` 等）用它认出是哪个任务：执行中任务的令牌才有效。
     * @returns 任务在哪台机器上、是哪个 Bot 的；令牌无效或任务已结束时返回 `undefined`（接口回 401）
     */
    jobByToken(token: string): RunningJob | undefined {
      const job = tokens.get(token);
      return (
        job && { id: job.id, machineId: job.machineId, botId: job.botId, sessionId: job.sessionId }
      );
    },

    /** 给 `/api/stream` 用：执行中任务的令牌才有效，用量累加到这个任务上。 */
    authorize(token: string): StreamGrant | undefined {
      const job = tokens.get(token);
      const model = job && dispatches.get(job.id)?.message.model;
      if (!job || !model) return undefined;
      return {
        model: { provider: model.provider, id: model.id },
        // Bot 和会话的 id 长度不固定，取定长的哈希；同一个 Bot 的同一个会话得到同一个值。
        session: createHash("sha256")
          .update(`${job.botId}\n${job.sessionId}`)
          .digest("hex")
          .slice(0, 32),
        onUsage(u) {
          job.usage.input += u.input;
          job.usage.output += u.output;
          job.usage.cacheRead += u.cacheRead;
          job.usage.cacheWrite += u.cacheWrite;
        },
      };
    },
  };
}
