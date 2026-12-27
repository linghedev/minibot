/**
 * 本地 MCP 客户端经标准输入和输出收发以换行分隔的 JSON-RPC 消息。握手取得工具清单后才开放调用。
 * 协议错误、超时和取消会结束进程，外部错误正文不会传给调用方。
 */
import { addAbortListener } from "node:events";
import { type ProcessOptions, startProcess } from "./process.ts";

const PREFERRED_VERSION = "2025-06-18";
const SUPPORTED_VERSIONS = new Set(["2024-11-05", "2025-03-26", PREFERRED_VERSION, "2025-11-25"]);
const FRAME_MAX_BYTES = 32 * 1024 * 1024;
const LIST_PAGES_MAX = 20;
const TOOLS_MAX = 500;
const TEXT_MAX_CHARS = 100_000;
const IMAGE_MAX_BYTES = 5 * 1024 * 1024;
const IMAGES_MAX = 4;
const IMAGE_MIMES = new Set(["image/png", "image/jpeg", "image/webp", "image/gif"]);

/** 文字段按原顺序以换行连接。图片使用已校验的 base64 编码。 */
export type LocalMcpResult = {
  text: string;
  images?: { mime: string; data: string }[] | undefined;
};

/** tools 是握手时的清单。取消或超时会关闭整个连接。close 可并发调用，等待同一次清理。 */
export type LocalMcp = {
  tools: readonly string[];
  call(name: string, args: Record<string, unknown>, signal?: AbortSignal): Promise<LocalMcpResult>;
  close(): Promise<void>;
};

type ElicitDecision = "accept" | "decline" | { action: "accept"; content: Record<string, string> };
type OnElicit = (params: unknown, signal: AbortSignal) => Promise<ElicitDecision>;
type RpcId = number | string;
type PendingRequest = {
  method: string;
  resolve: (result: Record<string, unknown>) => void;
  reject: (error: Error) => void;
};
type Elicitation = { id: RpcId; toolId: number; controller: AbortController };
type Form = { properties: Record<string, unknown>; required: readonly string[] };

class McpError extends Error {}
class McpRequestError extends McpError {}

const decline = { action: "decline" } as const;

const isObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

function formOf(params: unknown): Form | undefined {
  if (
    !isObject(params) ||
    (params.mode !== undefined && params.mode !== "form") ||
    typeof params.message !== "string" ||
    !isObject(params.requestedSchema) ||
    params.requestedSchema.type !== "object"
  )
    return;
  const { properties, required = [] } = params.requestedSchema;
  if (
    !isObject(properties) ||
    !Array.isArray(required) ||
    !required.every(
      (key: unknown): key is string => typeof key === "string" && Object.hasOwn(properties, key),
    )
  )
    return;
  return { properties, required };
}

function formReply(form: Form, decision: ElicitDecision) {
  if (decision === "accept") return form.required.length ? decline : { action: "accept" };
  if (decision === "decline" || decision?.action !== "accept" || !isObject(decision.content))
    return decline;
  const entries = Object.entries(decision.content);
  if (form.required.some((key) => !Object.hasOwn(decision.content, key))) return decline;
  for (const [key, value] of entries) {
    const field = form.properties[key];
    if (
      !Object.hasOwn(form.properties, key) ||
      !isObject(field) ||
      field.type !== "string" ||
      typeof value !== "string"
    )
      return decline;
    if (field.enum !== undefined && (!Array.isArray(field.enum) || !field.enum.includes(value)))
      return decline;
    if (
      field.oneOf !== undefined &&
      (!Array.isArray(field.oneOf) ||
        !field.oneOf.some((choice: unknown) => isObject(choice) && choice.const === value))
    )
      return decline;
  }
  return { action: "accept", content: Object.fromEntries(entries) };
}

function imageOf(item: Record<string, unknown>) {
  const { mimeType, data } = item;
  if (typeof mimeType !== "string" || !IMAGE_MIMES.has(mimeType) || typeof data !== "string")
    throw new McpError("本地 MCP 返回的图片格式无效");
  if (data.length > Math.ceil(IMAGE_MAX_BYTES / 3) * 4)
    throw new McpError("本地 MCP 返回的图片超过大小上限");
  const decoded = Buffer.from(data, "base64");
  if (decoded.length > IMAGE_MAX_BYTES) throw new McpError("本地 MCP 返回的图片超过大小上限");
  if (!decoded.length || decoded.toString("base64") !== data)
    throw new McpError("本地 MCP 返回的图片编码无效");
  return { mime: mimeType, data };
}

function toolResult(result: Record<string, unknown>): LocalMcpResult {
  const { content, isError, structuredContent } = result;
  if (
    !Array.isArray(content) ||
    (isError !== undefined && typeof isError !== "boolean") ||
    (structuredContent !== undefined && !isObject(structuredContent))
  )
    throw new McpError("本地 MCP 的工具结果格式无效");
  if (isError) throw new McpRequestError("本地 MCP 工具报告调用失败");

  const texts: string[] = [];
  const images: NonNullable<LocalMcpResult["images"]> = [];
  for (const item of content as unknown[]) {
    if (!isObject(item)) throw new McpError("本地 MCP 的工具内容格式无效");
    if (item.type === "text" && typeof item.text === "string") {
      texts.push(item.text);
    } else if (item.type === "image") {
      if (images.length === IMAGES_MAX) throw new McpError("本地 MCP 返回的图片超过数量上限");
      images.push(imageOf(item));
    } else {
      throw new McpError("本地 MCP 的工具内容类型无效或不受支持");
    }
  }
  const text =
    texts.length || structuredContent === undefined
      ? texts.join("\n")
      : JSON.stringify(structuredContent);
  if (text.length > TEXT_MAX_CHARS) throw new McpError("本地 MCP 的文字结果超过长度上限");
  return images.length ? { text, images } : { text };
}

async function listTools(
  request: (method: string, params: Record<string, unknown>) => Promise<Record<string, unknown>>,
) {
  const names = new Set<string>();
  const cursors = new Set<string>();
  let nextCursor: string | undefined;
  for (let page = 0; page < LIST_PAGES_MAX; page++) {
    const result = await request(
      "tools/list",
      nextCursor === undefined ? {} : { cursor: nextCursor },
    );
    if (!Array.isArray(result.tools)) throw new McpError("本地 MCP 的工具清单格式无效");
    for (const item of result.tools as unknown[]) {
      if (!isObject(item) || typeof item.name !== "string" || !item.name.trim())
        throw new McpError("本地 MCP 的工具名称格式无效");
      names.add(item.name);
      if (names.size > TOOLS_MAX) throw new McpError("本地 MCP 的工具数量超过上限");
    }
    if (result.nextCursor === undefined) return names;
    if (typeof result.nextCursor !== "string" || cursors.has(result.nextCursor))
      throw new McpError("本地 MCP 的工具清单分页无效");
    nextCursor = result.nextCursor;
    cursors.add(nextCursor);
  }
  throw new McpError("本地 MCP 的工具清单页数超过上限");
}

/**
 * 启动并初始化本地 MCP。timeoutMs 分别限制整个握手及每次调用，signal 也可在握手后关闭连接。
 * 表单只在能归属到单次工具调用时交给回调，回调负责确认内容的含义，返回值必须符合已声明的字符串字段。
 */
export async function startLocalMcp(
  options: ProcessOptions & {
    clientName?: string | undefined;
    onElicit?: OnElicit | undefined;
  },
  signal?: AbortSignal,
): Promise<LocalMcp> {
  if (signal?.aborted) throw new McpError("本地 MCP 已取消");
  const { onElicit } = options;
  const pending = new Map<number, PendingRequest>();
  const decoder = new TextDecoder("utf-8", { fatal: true });
  let fragments: Buffer[] = [];
  let frameBytes = 0;
  let nextId = 1;
  let ready = false;
  let closedError: Error | undefined;
  let closing: Promise<void> | undefined;
  let elicitation: Elicitation | undefined;

  const child = startProcess(options, read, () => {
    const message = frameBytes ? "本地 MCP 提前退出，消息不完整" : "本地 MCP 的输出管道已关闭";
    void shutdown(new McpError(message));
  });
  const maxFrameBytes = Math.min(child.maxBytes, FRAME_MAX_BYTES);
  const cancel = () => void shutdown(new McpError("本地 MCP 已取消"));
  const abort = signal && addAbortListener(signal, cancel);
  void child.done.then((error) => shutdown(error ?? new McpError("本地 MCP 进程已退出")));

  function abortElicitation() {
    const current = elicitation;
    elicitation = undefined;
    current?.controller.abort();
  }

  function shutdown(error: Error, graceful = false): Promise<void> {
    if (closing) return closing;
    closedError = error;
    closing = (graceful ? child.close() : child.stop(error)).then(() => {});
    abort?.[Symbol.dispose]();
    fragments = [];
    for (const waiting of pending.values()) waiting.reject(error);
    pending.clear();
    abortElicitation();
    return closing;
  }

  function send(message: Record<string, unknown>) {
    let line: string;
    try {
      line = JSON.stringify({ jsonrpc: "2.0", ...message }) + "\n";
    } catch {
      throw new McpError("本地 MCP 的消息无法编码");
    }
    if (Buffer.byteLength(line) > maxFrameBytes) throw new McpError("本地 MCP 的消息超过字节上限");
    child.write(line);
  }

  async function replyToForm(prompt: Elicitation, params: unknown, form: Form, handler: OnElicit) {
    let result: ReturnType<typeof formReply> = decline;
    try {
      result = formReply(form, await handler(params, prompt.controller.signal));
    } catch {
      // 审批回调可能失败或被取消，按拒绝处理。
    }
    if (elicitation !== prompt) return;
    elicitation = undefined;
    try {
      send({ id: prompt.id, result });
    } catch (error) {
      void shutdown(
        error instanceof McpError ? error : new McpError("无法发送本地 MCP 的审批结果"),
      );
    }
  }

  function serverRequest(id: RpcId, method: string, params: unknown) {
    if (elicitation?.id === id) throw new McpError("本地 MCP 重复使用了请求编号");
    if (method === "ping") {
      send({ id, result: {} });
    } else if (method === "elicitation/create") {
      const form = formOf(params);
      const calls = [...pending].filter(([, waiting]) => waiting.method === "tools/call");
      const call = calls[0];
      if (!onElicit || !form || elicitation || !call || calls.length !== 1) {
        send({ id, result: decline });
        return;
      }
      elicitation = { id, toolId: call[0], controller: new AbortController() };
      void replyToForm(elicitation, params, form, onElicit);
    } else {
      send({ id, error: { code: -32601, message: "Method not found" } });
    }
  }

  function receive(message: unknown) {
    if (!isObject(message) || message.jsonrpc !== "2.0")
      throw new McpError("本地 MCP 返回了无效的 JSON-RPC 消息");
    const { id, method, params, result, error } = message;
    if (Object.hasOwn(message, "method")) {
      if (
        typeof method !== "string" ||
        result !== undefined ||
        error !== undefined ||
        (params !== undefined && !isObject(params))
      )
        throw new McpError("本地 MCP 返回了无效的 JSON-RPC 请求");
      if (typeof id === "string" || (typeof id === "number" && Number.isSafeInteger(id))) {
        serverRequest(id, method, params);
      } else if (id !== undefined) {
        throw new McpError("本地 MCP 返回了无效的请求编号");
      } else if (
        method === "notifications/cancelled" &&
        elicitation &&
        isObject(params) &&
        params.requestId === elicitation.id
      ) {
        abortElicitation();
      }
      return;
    }

    const waiting = typeof id === "number" ? pending.get(id) : undefined;
    if (!waiting || typeof id !== "number") throw new McpError("本地 MCP 返回了无法匹配的响应");
    if (
      result === undefined &&
      isObject(error) &&
      Number.isSafeInteger(error.code) &&
      typeof error.message === "string"
    ) {
      waiting.reject(new McpRequestError("本地 MCP 返回 JSON-RPC 错误"));
    } else if (isObject(result) && error === undefined) {
      waiting.resolve(result);
    } else {
      throw new McpError("本地 MCP 的 JSON-RPC 响应格式无效");
    }
    pending.delete(id);
    if (elicitation?.toolId === id) abortElicitation();
  }

  function read(chunk: Buffer) {
    try {
      for (let start = 0; start < chunk.length;) {
        if (closing) return;
        const newline = chunk.indexOf(10, start);
        const end = newline === -1 ? chunk.length : newline;
        frameBytes += end - start;
        if (frameBytes + 1 > maxFrameBytes) throw new McpError("本地 MCP 的消息超过字节上限");
        if (end > start) fragments.push(chunk.subarray(start, end));
        if (newline === -1) return;
        const frame = Buffer.concat(fragments, frameBytes);
        fragments = [];
        frameBytes = 0;
        receive(JSON.parse(decoder.decode(frame)) as unknown);
        start = newline + 1;
      }
    } catch (error) {
      void shutdown(
        error instanceof McpError ? error : new McpError("本地 MCP 返回了无效的 JSON-RPC 消息"),
      );
    }
  }

  function request(method: string, params: Record<string, unknown>) {
    if (closedError) throw closedError;
    const id = nextId++;
    // 子进程的响应只能在本次写入之后的事件中到达。
    send({ id, method, params });
    return new Promise<Record<string, unknown>>((resolve, reject) => {
      pending.set(id, { method, resolve, reject });
    });
  }

  async function timed<T>(action: () => Promise<T>, callSignal?: AbortSignal): Promise<T> {
    if (signal?.aborted || callSignal?.aborted) cancel();
    if (closedError) {
      await closing;
      throw closedError;
    }
    const callAbort = callSignal && addAbortListener(callSignal, cancel);
    const timer = setTimeout(
      () => void shutdown(new McpError("本地 MCP 请求超时")),
      child.timeoutMs,
    );
    try {
      const result = await action();
      if (closedError) throw closedError;
      return result;
    } catch (error) {
      if (ready && !closedError && error instanceof McpRequestError) throw error;
      const reason =
        closedError ?? (error instanceof McpError ? error : new McpError("本地 MCP 通信失败"));
      await shutdown(reason);
      throw reason;
    } finally {
      clearTimeout(timer);
      callAbort?.[Symbol.dispose]();
    }
  }

  const tools = await timed(async () => {
    const init = await request("initialize", {
      protocolVersion: PREFERRED_VERSION,
      capabilities: { elicitation: {} },
      clientInfo: { name: options.clientName ?? "minibot", version: "1.0.0" },
    });
    if (typeof init.protocolVersion !== "string" || !SUPPORTED_VERSIONS.has(init.protocolVersion))
      throw new McpError("本地 MCP 使用了不兼容的协议版本");
    send({ method: "notifications/initialized" });
    return listTools(request);
  });
  ready = true;

  return {
    tools: Object.freeze([...tools]),
    call: (name, args, callSignal) =>
      timed(async () => {
        if (!tools.has(name)) throw new McpRequestError("本地 MCP 未提供这个工具");
        return toolResult(await request("tools/call", { name, arguments: args }));
      }, callSignal),
    close: () => shutdown(new McpError("本地 MCP 已关闭"), true),
  };
}
