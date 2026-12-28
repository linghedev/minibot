/**
 * 云端应用的一次操作对应一条主动连出的加密通道。网关为每条连接选一次性挑战，
 * Server 把操作内容一起签名。能力只在 run 的通道有效，普通存储请求不能发起回调。
 */
import { createHmac, randomUUID, timingSafeEqual } from "node:crypto";
import { WebSocket } from "ws";
import { z } from "zod";
import { AppError } from "#core/errors.ts";
import { appRpcSchema } from "#features/apps/runtime/bindings.ts";
import type { RuntimeInput } from "#features/apps/runtime/runtime.ts";

const frame = z.discriminatedUnion("type", [
  z.strictObject({ type: z.literal("challenge"), nonce: z.uuid(), proof: z.base64().length(44) }),
  z.strictObject({ type: z.literal("invoke"), id: z.int().positive(), input: z.unknown() }),
  z.strictObject({ type: z.literal("done"), value: z.unknown() }),
  z.strictObject({ type: z.literal("error"), code: z.string() }),
]);

const messages = new Map([
  ["auth", "Cloudflare 网关凭证无效"],
  ["mismatch", "已执行的应用迁移不能修改"],
  ["storage", "Cloudflare 应用存储操作失败"],
  ["large", "Cloudflare 应用返回的内容过大"],
  ["runtime", "Cloudflare 应用执行失败"],
]);

const MAX_MESSAGE = 5 * 1024 * 1024;
const unavailable = () => new AppError("conflict", "Cloudflare 应用网关不可用");

/** 一个通道只服务一个已配对的网关。地址只允许 HTTPS，禁止自动跟随重定向。 */
export function createChannel(
  config: { url: string; token: string },
  connect = (url: URL, clientNonce: string) =>
    new WebSocket(url, {
      headers: { "x-minibot-nonce": clientNonce },
      perMessageDeflate: false,
      maxPayload: MAX_MESSAGE,
      handshakeTimeout: 8_000,
      followRedirects: false,
    }),
) {
  const url = URL.parse(config.url);
  if (
    !url ||
    url.protocol !== "https:" ||
    url.username ||
    url.password ||
    url.pathname !== "/" ||
    url.search ||
    url.hash
  )
    throw new AppError("invalid", "Cloudflare 网关需要不带凭证、查询参数和片段的 HTTPS 根地址");
  if (config.token.trim().length < 32)
    throw new AppError("invalid", "Cloudflare 网关凭证至少需要 32 个字符");
  url.protocol = "wss:";
  url.pathname = "/v1/apps";
  const endpoint = url;
  const pending = new Map<() => void, string>();
  let closed = false;

  async function call(
    command: { appId: string; type: string; [name: string]: unknown },
    input?: RuntimeInput,
  ): Promise<unknown> {
    if (closed || input?.request.signal.aborted) throw unavailable();
    if (!/^[a-z0-9-]{1,80}$/.test(command.appId)) throw new AppError("invalid", "应用编号不合法");
    if (pending.size >= 64) throw new AppError("too-many", "Cloudflare 应用并发请求过多");
    const payload = JSON.stringify(command);
    if (Buffer.byteLength(payload) > MAX_MESSAGE - 128)
      throw new AppError("too-large", "发送到 Cloudflare 的内容过大");

    const clientNonce = randomUUID();
    const socket = connect(endpoint, clientNonce);
    return new Promise((resolve, reject) => {
      let authorized = false;
      let sequence = 0;
      function finish(error?: Error, value?: unknown) {
        if (!pending.delete(abort)) return;
        clearTimeout(timer);
        input?.request.signal.removeEventListener("abort", abort);
        if (error) {
          socket.terminate();
          reject(error);
        } else {
          socket.close();
          resolve(value);
        }
      }
      const abort = () => finish(unavailable());
      const timer = setTimeout(
        () => finish(new AppError("conflict", "Cloudflare 应用请求超时")),
        30_000,
      );
      pending.set(abort, command.appId);
      input?.request.signal.addEventListener("abort", abort, { once: true });
      socket.on("error", abort);
      socket.once("close", abort);

      async function receive(raw: string) {
        if (!pending.has(abort)) return;
        const message = frame.parse(JSON.parse(raw));
        if (message.type === "challenge" && !authorized) {
          // 双方都验证随机挑战。地址配错时不能把应用源码或成员数据送给未配对的网关。
          const expected = createHmac("sha256", config.token)
            .update("gateway\n" + clientNonce + "\n" + message.nonce)
            .digest();
          const proof = Buffer.from(message.proof, "base64");
          if (proof.byteLength !== expected.byteLength || !timingSafeEqual(expected, proof))
            return finish(new AppError("conflict", "Cloudflare 网关凭证无效"));
          authorized = true;
          const signature = createHmac("sha256", config.token)
            .update(message.nonce + "\n" + payload)
            .digest("base64");
          socket.send(signature + "\n" + payload);
          return;
        }
        if (!authorized) return abort();
        if (message.type === "error") {
          const reason = messages.get(message.code);
          finish(
            reason
              ? new AppError(message.code === "large" ? "too-large" : "conflict", reason)
              : unavailable(),
          );
          return;
        }
        if (message.type === "done") {
          finish(undefined, message.value);
          return;
        }
        if (!input || message.type !== "invoke" || message.id !== ++sequence || sequence > 64)
          return abort();
        const rpc = appRpcSchema.safeParse(message.input);
        if (!rpc.success) {
          socket.send(JSON.stringify({ id: message.id, error: "应用调用参数不合法" }));
          return;
        }
        const { operation, args } = rpc.data;
        let result: unknown;
        try {
          result = { id: message.id, value: (await input.invoke(operation, args)) ?? null };
        } catch (error) {
          result = {
            id: message.id,
            error: error instanceof AppError ? error.message : "调用应用能力失败",
          };
        }
        if (!pending.has(abort)) return;
        const body = JSON.stringify(result);
        if (Buffer.byteLength(body) > MAX_MESSAGE) return abort();
        socket.send(body);
      }
      socket.on("message", (data, binary) => {
        if (binary) return abort();
        void receive(data.toString()).catch(abort);
      });
    });
  }

  return {
    call,
    evict(appId: string) {
      for (const [abort, id] of pending) if (id === appId) abort();
    },
    close() {
      closed = true;
      for (const abort of pending.keys()) abort();
    },
  };
}
