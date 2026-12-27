/**
 * 连接（MCP，D5）的客户端：只实现这一版用到的三个方法 `initialize`、`tools/list`、`tools/call`（加上探活用的 `ping`），
 * 按 MCP 的 Streamable HTTP 和远程的服务说话：每个请求一次 POST，响应是 JSON 或 SSE。
 *
 * 没有用官方的 `@modelcontextprotocol/sdk`：它带着 express、zod、ajv 等一串依赖，都要打进发布包；而这里只要三个方法，
 * 自己写更小，也方便控制重定向、超时和错误信息（错误信息会交给模型和网页，要写成中文，并且由调用方抹掉凭证）。
 *
 * 收到的内容一律不可信：响应要是 JSON-RPC 的格式，工具清单逐条校验，不合格的工具丢掉；单条消息超过上限时按出错处理。
 * 抛出的 `McpError` 只包含本地生成的原因，服务返回的错误正文和重定向地址可能含凭证。
 */
import type { IncomingMessage } from "node:http";
import { checkTarget, McpNetworkPolicyError, requestRemote } from "./mcp-network.ts";
import { scrub } from "./rules.ts";

/** 发起连接时用的 MCP 协议版本。服务回的版本不同也接受，之后的请求头带服务回的那个。 */
const PROTOCOL_VERSION = "2025-06-18";

// 一条消息（一个响应体）最多这么多字节：4 张 5 MB 的图片按 base64 编码后约 27 MB。
const MESSAGE_MAX_BYTES = 40 * 1024 * 1024;
// 工具清单最多翻几页、最多留几个工具。
const LIST_PAGES_MAX = 20;
const TOOLS_MAX = 500;

/** 连接、调用失败。`message` 是给人和模型看的一句中文。 */
export class McpError extends Error {}

/** 再连也是同样结果的错误（如服务返回了重定向）：要等连接的设置改了才有用，调用方不用按退避重试。 */
export class McpSettingsError extends McpError {}

/** 鉴权失败（HTTP 401、403）：凭证不对或已失效，再连一次也一样，要等凭证换了。 */
export class McpAuthError extends McpError {}

/** MCP 服务提供的一个工具。`inputSchema` 是参数的 JSON Schema，已经确认是一个对象。 */
export type McpToolInfo = {
  name: string;
  description?: string;
  inputSchema: Record<string, unknown>;
  readOnly?: boolean;
};

/** `tools/call` 的结果：`content` 是服务给的内容数组（还没校验每一项），`isError` 是服务报告的出错。 */
export type McpCallResult = { content: unknown[]; isError: boolean; structuredContent?: unknown };

/** 一条已经完成握手的连接。 */
export type McpClient = {
  /** 握手后取到的工具清单。 */
  tools: McpToolInfo[];
  /** 调用一个工具。超时、连接断开、服务回 JSON-RPC 错误时抛 `McpError`；服务报告的工具出错不抛，看 `isError`。 */
  call(
    name: string,
    args: Record<string, unknown>,
    timeoutMs: number,
    signal?: AbortSignal,
  ): Promise<McpCallResult>;
  /** 探活，失败时抛 `McpError`。 */
  ping(timeoutMs: number): Promise<void>;
  /** 断开，告诉服务结束会话（最多等 2 秒）。可以重复调用。 */
  close(): Promise<void>;
};

/** `connectHttp` 的选项。 */
export type ConnectOptions = {
  /** 握手和取工具清单各自最多等多久，毫秒。 */
  timeoutMs: number;
  /** 连接被改动或关闭时立即停止尚未完成的握手。 */
  signal?: AbortSignal | undefined;
  /** 远端可能在工具清单中回显的凭证。 */
  hidden?: ReadonlySet<string> | undefined;
};

type RpcResponse = { id: unknown; result?: unknown; error?: unknown };

const isObject = (v: unknown): v is Record<string, unknown> =>
  typeof v === "object" && v !== null && !Array.isArray(v);

function resultOf(response: RpcResponse): unknown {
  if (response.error !== undefined) throw new McpError("MCP 服务返回 JSON-RPC 错误");
  return response.result;
}

// 工具清单里的一项，不合格的返回 `undefined`（丢掉，不让整条连接失败）。
function toolInfo(v: unknown, hidden: ReadonlySet<string>): McpToolInfo | undefined {
  if (!isObject(v) || typeof v.name !== "string" || v.name.trim() === "") return undefined;
  const schema = isObject(v.inputSchema) ? v.inputSchema : {};
  if (scrub(v.name, hidden) !== v.name) return undefined;
  if (hidden.size) {
    const json = JSON.stringify(schema);
    for (const token of hidden)
      if (json.includes(JSON.stringify(token).slice(1, -1))) return undefined;
  }
  return {
    name: v.name.slice(0, 200),
    ...(typeof v.description === "string" &&
      v.description.trim() && { description: scrub(v.description, hidden).slice(0, 4000) }),
    inputSchema: { ...schema, type: "object" },
    ...(isObject(v.annotations) &&
      v.annotations.readOnlyHint === true &&
      v.annotations.destructiveHint !== true && { readOnly: true }),
  };
}

async function listAll(
  request: (method: string, params: object) => Promise<unknown>,
  hidden: ReadonlySet<string>,
) {
  const tools: McpToolInfo[] = [];
  let cursor: string | undefined;
  for (let page = 0; page < LIST_PAGES_MAX; page++) {
    const result = await request("tools/list", cursor ? { cursor } : {});
    if (!isObject(result) || !Array.isArray(result.tools))
      throw new McpError("MCP 服务返回的工具清单格式不对");
    for (const item of result.tools) {
      const tool = toolInfo(item, hidden);
      if (tool && !tools.some((t) => t.name === tool.name)) tools.push(tool);
    }
    cursor = typeof result.nextCursor === "string" && result.nextCursor ? result.nextCursor : "";
    if (!cursor || tools.length >= TOOLS_MAX) break;
  }
  return tools.slice(0, TOOLS_MAX);
}

function callResult(result: unknown): McpCallResult {
  if (!isObject(result)) throw new McpError("MCP 服务返回的调用结果格式不对");
  return {
    content: Array.isArray(result.content) ? result.content : [],
    isError: result.isError === true,
    ...(result.structuredContent !== undefined && {
      structuredContent: result.structuredContent,
    }),
  };
}

const initializeParams = {
  protocolVersion: PROTOCOL_VERSION,
  capabilities: {},
  clientInfo: { name: "minibot", version: "0.2" },
};

// 读一个响应体，超过上限时放弃。
async function readCapped(body: IncomingMessage): Promise<string> {
  const decoder = new TextDecoder();
  let text = "";
  let size = 0;
  for await (const chunk of body) {
    size += chunk.byteLength;
    if (size > MESSAGE_MAX_BYTES) throw new McpError("MCP 服务返回的内容太大");
    text += decoder.decode(chunk, { stream: true });
  }
  return text + decoder.decode();
}

// 在 SSE 流里找 `id` 对应的响应。服务在响应之前可能先发通知或请求，跳过；流结束都没有等到时出错。
async function readSse(body: IncomingMessage, id: number): Promise<RpcResponse> {
  const decoder = new TextDecoder();
  let buffer = "";
  let data: string[] = [];
  let size = 0;
  try {
    for await (const chunk of body) {
      size += chunk.byteLength;
      if (size > MESSAGE_MAX_BYTES) throw new McpError("MCP 服务返回的内容太大");
      buffer += decoder.decode(chunk, { stream: true });
      let newline: number;
      while ((newline = buffer.indexOf("\n")) >= 0) {
        const line = buffer.slice(0, newline).replace(/\r$/, "");
        buffer = buffer.slice(newline + 1);
        if (line.startsWith("data:")) data.push(line.slice(5).replace(/^ /, ""));
        else if (line === "" && data.length > 0) {
          const message = parseJson(data.join("\n"));
          data = [];
          for (const item of Array.isArray(message) ? message : [message])
            if (isObject(item) && item.id === id && !("method" in item)) return item as RpcResponse;
        }
      }
    }
  } finally {
    // 拿到响应之后不再读剩下的流：服务可能一直开着它。
    body.destroy();
  }
  throw new McpError("MCP 服务没有返回响应就结束了");
}

function parseJson(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    // 不是 JSON，由调用方按格式不对处理
    return undefined;
  }
}

function networkReason(error: unknown, url: URL): string {
  const code = (error as NodeJS.ErrnoException).code;
  if (code === "ECONNREFUSED") return `连不上 ${url.host}（拒绝连接）`;
  if (code === "ENOTFOUND" || code === "EAI_AGAIN") return `连不上 ${url.host}（找不到这个地址）`;
  return `连不上 ${url.host}`;
}

/**
 * 连上一个远程的 MCP 服务（Streamable HTTP）：握手、发 `notifications/initialized`、取工具清单。
 * HTTP 没有常开的连接，断开要靠调用方定时 `ping` 发现。
 * @param headers 已经展开过的请求头（含凭证）
 * @throws `McpError`：连不上、鉴权失败（HTTP 401、403）、超时、返回的不是 MCP 的响应
 */
export async function connectHttp(
  url: string,
  headers: Record<string, string>,
  options: ConnectOptions,
): Promise<McpClient> {
  let target: URL;
  try {
    target = new URL(url);
    checkTarget(target);
  } catch (error) {
    throw new McpSettingsError(
      error instanceof McpNetworkPolicyError ? error.message : "MCP 地址格式不对",
    );
  }
  let nextId = 1;
  let sessionId: string | undefined;
  let version = PROTOCOL_VERSION;
  const closing = new AbortController();

  async function post<T>(
    body: object,
    timeoutMs: number,
    signal: AbortSignal | undefined,
    read: (response: IncomingMessage) => Promise<T>,
  ): Promise<T> {
    const signals = [AbortSignal.timeout(timeoutMs), closing.signal];
    if (signal) signals.push(signal);
    if (options.signal) signals.push(options.signal);
    const all = AbortSignal.any(signals);
    try {
      const response = await requestRemote(
        target,
        "POST",
        {
          ...headers,
          "content-type": "application/json",
          accept: "application/json, text/event-stream",
          "mcp-protocol-version": version,
          ...(sessionId && { "mcp-session-id": sessionId }),
        },
        all,
        JSON.stringify(body),
      );
      const status = response.statusCode ?? 0;
      if (status >= 200 && status < 300) return await read(response);
      response.destroy();
      if (status >= 300 && status < 400)
        throw new McpSettingsError(
          `MCP 服务返回了重定向（HTTP ${status}），不跟随：把地址改成重定向之后的那个`,
        );
      if (status === 401 || status === 403) throw new McpAuthError(`鉴权失败（HTTP ${status}）`);
      if (status === 404 && sessionId)
        throw new McpError("MCP 服务的会话已失效（HTTP 404），需要重新连接");
      throw new McpError(`MCP 服务返回 HTTP ${status}`);
    } catch (error) {
      if (error instanceof McpError) throw error;
      if (error instanceof McpNetworkPolicyError) throw new McpSettingsError(error.message);
      if (signal?.aborted || closing.signal.aborted || options.signal?.aborted)
        throw new McpError("已停止");
      if (all.aborted)
        throw new McpError(`MCP 服务在 ${Math.round(timeoutMs / 1000)} 秒内没有响应`);
      throw new McpError(networkReason(error, target));
    }
  }

  async function request(method: string, params: object, timeoutMs: number, signal?: AbortSignal) {
    const id = nextId++;
    return post({ jsonrpc: "2.0", id, method, params }, timeoutMs, signal, async (response) => {
      const session = response.headers["mcp-session-id"];
      if (method === "initialize" && typeof session === "string") sessionId = session;
      const type = response.headers["content-type"] ?? "";
      let message: unknown;
      if (type.includes("text/event-stream")) message = await readSse(response, id);
      else {
        const parsed = parseJson(await readCapped(response));
        message = Array.isArray(parsed) ? parsed.find((m) => isObject(m) && m.id === id) : parsed;
      }
      if (
        !isObject(message) ||
        message.id !== id ||
        (!("result" in message) && !("error" in message))
      )
        throw new McpError("返回的不是 MCP 的响应，地址对吗？");
      return resultOf(message as RpcResponse);
    });
  }

  const init = await request("initialize", initializeParams, options.timeoutMs);
  if (isObject(init) && typeof init.protocolVersion === "string") version = init.protocolVersion;
  // 通知没有响应（服务回 202），失败也不影响之后的请求。
  await post(
    { jsonrpc: "2.0", method: "notifications/initialized" },
    options.timeoutMs,
    undefined,
    async (response) => void response.destroy(),
  ).catch(() => {});
  const tools = await listAll(
    (method, params) => request(method, params, options.timeoutMs),
    options.hidden ?? new Set(),
  );

  return {
    tools,
    call: async (name, args, timeoutMs, signal) =>
      callResult(await request("tools/call", { name, arguments: args }, timeoutMs, signal)),
    ping: async (timeoutMs) => void (await request("ping", {}, timeoutMs)),
    async close() {
      if (closing.signal.aborted) return;
      closing.abort();
      // 告诉服务结束这个会话；失败没关系，服务自己也会过期清掉。
      if (sessionId)
        await requestRemote(
          target,
          "DELETE",
          { ...headers, "mcp-session-id": sessionId },
          AbortSignal.timeout(2000),
        )
          .then((r) => r.destroy())
          .catch(() => {});
    },
  };
}
