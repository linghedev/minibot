/**
 * server 和 workerd 各在私有目录里监听一个 Unix 套接字。分派模块用一次性凭证领取源码，
 * 此后的 RPC 只按这份凭证找 invoke。请求结束或取消后立即撤销凭证，不接受应用传来的身份。
 */
import { randomBytes } from "node:crypto";
import { createServer, request, type IncomingMessage, type ServerResponse } from "node:http";
import { Readable } from "node:stream";
import { AppError } from "#core/errors.ts";
import { appHeaders, appRpcSchema } from "./bindings.ts";
import type { RuntimeInput } from "./runtime.ts";

const MAX_RPC_BYTES = 5 * 1024 * 1024;
const MAX_REQUEST_BYTES = 512 * 1024;
const MAX_RESPONSE_BYTES = 2 * 1024 * 1024;
const MAX_CALLS = 64;

type Session = {
  input: RuntimeInput;
  signal: AbortSignal;
  pending: Set<ServerResponse>;
  opened: boolean;
  calls: number;
};

async function readBytes(stream: AsyncIterable<Uint8Array>, limit: number, message: string) {
  const chunks: Uint8Array[] = [];
  let size = 0;
  for await (const chunk of stream) {
    size += chunk.byteLength;
    if (size > limit) throw new AppError("too-large", message);
    chunks.push(chunk);
  }
  return Buffer.concat(chunks, size);
}

function send(res: ServerResponse, status: number, data: unknown) {
  const body = JSON.stringify(data ?? null);
  if (Buffer.byteLength(body) > MAX_RPC_BYTES)
    throw new AppError("too-large", "应用调用结果不能超过 5 MB");
  res.writeHead(status, { "content-type": "application/json" }).end(body);
}

async function handle(session: Session, req: IncomingMessage, res: ServerResponse) {
  const { input, signal } = session;
  if (!session.opened && req.url === "/open") {
    session.opened = true;
    const { url, method, headers, body } = input.request;
    return send(res, 200, {
      code: input.code,
      url,
      method,
      headers: [...appHeaders(headers)],
      hasBody: body !== null,
    });
  }
  if (!session.opened || req.url !== "/invoke") return send(res, 403, { error: "调用无效" });
  if (++session.calls > MAX_CALLS) return send(res, 429, { error: "应用调用次数过多" });
  const body = await readBytes(req, MAX_RPC_BYTES, "应用调用参数不能超过 5 MB");
  const call = appRpcSchema.safeParse(JSON.parse(body.toString()));
  if (!call.success) return send(res, 400, { error: "应用调用参数不合法" });
  // 读取请求体期间可能已取消，取消后不能再发起有副作用的操作。
  signal.throwIfAborted();
  const result = await input.invoke(call.data.operation, call.data.args);
  if (!signal.aborted && !res.destroyed) send(res, 200, result);
}

function dispatch(socketPath: string, ticket: string, body: Buffer, signal: AbortSignal) {
  return new Promise<IncomingMessage>((resolve, reject) => {
    const client = request(
      {
        socketPath,
        signal,
        method: "POST",
        agent: false,
        headers: { authorization: ticket, "content-length": body.length },
      },
      resolve,
    );
    client.on("error", reject);
    client.end(body);
  });
}

/** 每个 workerd 进程有自己的凭证表。调用方负责监听和关闭 server，run 在读完响应后才撤销调用能力。 */
export function createRuntimeChannel() {
  const sessions = new Map<string, Session>();
  const server = createServer((req, res) => {
    const session = sessions.get(req.headers.authorization ?? "");
    if (req.method !== "POST" || !session || session.signal.aborted)
      return send(res, 403, { error: "调用无效" });
    session.pending.add(res);
    res.once("close", () => session.pending.delete(res));
    void handle(session, req, res).catch((error: unknown) => {
      if (res.destroyed || res.headersSent) return;
      const reason = error instanceof AppError ? error.message : "调用应用能力失败";
      send(res, 400, { error: reason.slice(0, 1024) });
    });
  });

  async function run(socket: string, input: RuntimeInput, signal: AbortSignal) {
    signal.throwIfAborted();
    const body = input.request.body
      ? await readBytes(
          Readable.fromWeb(
            input.request.body as import("node:stream/web").ReadableStream<Uint8Array>,
            { signal },
          ),
          MAX_REQUEST_BYTES,
          "应用请求不能超过 512 KB",
        )
      : Buffer.alloc(0);
    const ticket = randomBytes(32).toString("hex");
    const ended = new AbortController();
    const active = AbortSignal.any([signal, ended.signal]);
    const pending = new Set<ServerResponse>();
    // 应用可能未等待所有 RPC 就返回了。不能让尚未结算的回调继续占用套接字。
    active.addEventListener(
      "abort",
      () => {
        sessions.delete(ticket);
        for (const res of pending) res.destroy();
      },
      { once: true },
    );
    active.throwIfAborted();
    sessions.set(ticket, { input, signal: active, pending, opened: false, calls: 0 });
    try {
      const response = await dispatch(socket, ticket, body, active);
      const bytes = await readBytes(response, MAX_RESPONSE_BYTES, "应用响应不能超过 2 MB");
      const headers = new Headers();
      for (let i = 0; i < response.rawHeaders.length; i += 2)
        headers.append(response.rawHeaders[i]!, response.rawHeaders[i + 1]!);
      const status = response.statusCode ?? 500;
      const noBody = input.request.method === "HEAD" || [204, 205, 304].includes(status);
      return new Response(noBody ? null : bytes, {
        status,
        statusText: response.statusMessage ?? "",
        headers: appHeaders(headers),
      });
    } finally {
      ended.abort();
    }
  }

  return { server, run };
}
