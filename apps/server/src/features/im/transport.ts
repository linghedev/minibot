/**
 * 原生适配器共用的连接生命周期。断开立即中止长轮询，事件回调里的失败交给连接管理器重建。
 * 仅接收明确点名或显式 /bot 指令的群消息；平台身份、回复地址与显示名分开校验。
 */
import { createHash, timingSafeEqual } from "node:crypto";
import { z } from "zod";
import { WebSocket } from "ws";
import { platformName, type ChannelKey } from "@minibot/protocol/api";
import { label, Rejected, request, type Adapter, type Incoming, type Receiver } from "./adapter.ts";

/** 只有通过平台验证的事件才可以标记为点名。 */
export type Envelope = Omit<Incoming, "thread" | "group" | "name"> & {
  thread?: string;
  group?: boolean;
  name?: string;
  mentioned?: boolean;
};
const id = z
  .string()
  .min(1)
  .max(4096)
  .regex(/^[^\p{Cc}]+$/u);
const envelope = z.object({
  sender: id,
  peer: id,
  thread: id.or(z.literal("")).default(""),
  group: z.boolean().default(false),
  externalId: id,
  text: z.string().max(100000),
  topic: z.string().optional(),
  name: z.string().optional(),
  quote: id.optional(),
  mentioned: z.boolean().optional(),
  media: z
    .array(z.object({ key: z.string().max(16384), name: z.string(), image: z.boolean() }))
    .max(64)
    .optional(),
});
/** 私聊绑定码不能从群里兑换，空事件、无效标识和群里普通聊天直接丢弃。 */
export async function accept(r: Receiver, raw: Envelope) {
  const e = envelope.safeParse(raw).data;
  if (!e || r.signal.aborted) return;
  const body = e.text.trim();
  if (e.group && !e.mentioned && !/^\/bot\s+/.test(body)) return;
  const text = e.group ? body.replace(/^\/bot\s+/, "").trim() : body;
  if (!text && !e.media?.length) return;
  await r.receive({
    sender: e.sender,
    peer: e.peer,
    group: e.group,
    thread: e.thread,
    externalId: e.externalId,
    text,
    name: label(e.name || e.peer),
    ...(e.topic && { topic: label(e.topic) }),
    ...(e.quote && { quote: e.quote }),
    ...(e.media?.length && { media: e.media }),
  });
}
/** 配置字段在读取时已按当前平台白名单校验，未提供时抛出不含密钥的错误。 */
export type Fields = (name: string) => string;
/** 账号指纹不在界面展示；默认禁用文件传输和通知回发。 */
export function channel(
  key: ChannelKey,
  identity: string,
  options: Partial<Adapter> & Pick<Adapter, "listen">,
): Adapter {
  return {
    name: platformName(key),
    identity: hash(key + "\n" + identity),
    async send() {
      throw new Rejected("通知不支持回复");
    },
    async download() {
      throw new Rejected("当前平台不支持下载此附件");
    },
    ...options,
  };
}
/** 外部编号使用摘要时必须保留平台范围。 */
export function hash(s: string) {
  return createHash("sha256").update(s).digest("hex");
}
/** 回调中的认证值不允许为空。 */
export function matches(a: string | null, b: string) {
  return !!a && !!b && timingSafeEqual(Buffer.from(hash(a)), Buffer.from(hash(b)));
}
/** 校验协议响应前不输出原错误或请求地址。 */
export async function json(url: string, init: RequestInit = {}, timeout = 15000): Promise<unknown> {
  const res = await request(url, init, timeout);
  if (!res.ok) {
    if (res.status === 429) throw new Rejected("平台限流", 5000);
    if (res.status >= 400 && res.status < 500)
      throw new Rejected("平台拒绝请求，请检查账号、权限或目标会话");
    throw new Error("平台请求失败");
  }
  return res.json();
}
/** 统一提供 JSON 请求体，令牌只进入请求头。 */
export function post(body: unknown, token?: string): RequestInit {
  return {
    method: "POST",
    headers: {
      "content-type": "application/json",
      ...(token && { authorization: "Bearer " + token }),
    },
    body: JSON.stringify(body),
  };
}
/** 等待正常停止，或由长连接异步回调通知失败。 */
export function session(r: Receiver) {
  const c = new AbortController();
  const signal = AbortSignal.any([r.signal, c.signal]);
  function fail() {
    if (!signal.aborted) c.abort();
  }
  function run(fn: () => Promise<unknown>) {
    if (!signal.aborted) void Promise.resolve().then(fn).catch(fail);
  }
  async function wait() {
    if (!signal.aborted)
      await new Promise<void>((done) =>
        signal.addEventListener("abort", () => done(), { once: true }),
      );
    if (!r.signal.aborted) throw new Error("连接断开");
  }
  return { signal, fail, run, wait };
}
/** 已就绪的入站回调等待当前安装被取消。 */
export async function ready(r: Receiver) {
  r.state(true);
  await session(r).wait();
}
/** 行协议避免无限缓冲。重连由网关统一调度。 */
export async function lines(res: Response, receive: (line: string) => Promise<void>) {
  if (!res.ok || !res.body) throw new Rejected("无法订阅，请检查地址和令牌");
  let rest = "";
  for await (const chunk of res.body.pipeThrough(new TextDecoderStream())) {
    rest += chunk;
    if (rest.length > 2_000_000) throw new Error("响应过长");
    const parts = rest.split("\n");
    rest = parts.pop()!;
    for (const line of parts) if (line.trim()) await receive(line.trim());
  }
  throw new Error("订阅结束");
}
/** 一个连接内按接收顺序处理消息，超时、失败和退出均释放连接。 */
export async function socket(
  r: Receiver,
  url: string,
  open: (s: WebSocket) => void,
  message: (s: WebSocket, data: unknown) => Promise<void>,
) {
  const s = new WebSocket(url, { maxPayload: 4 * 1024 * 1024, handshakeTimeout: 15000 });
  const life = session(r);
  let chain = Promise.resolve();
  let alive = true;
  const timer = setInterval(() => {
    if (s.readyState !== WebSocket.OPEN || !alive) return life.fail();
    alive = false;
    s.ping();
  }, 45000);
  s.on("pong", () => {
    alive = true;
  });
  s.on("open", () => life.run(async () => open(s)));
  s.on("message", (b) => {
    chain = chain
      .then(async () => {
        if (!life.signal.aborted) await message(s, JSON.parse(b.toString()));
      })
      .catch(life.fail);
  });
  s.on("close", life.fail);
  s.on("error", life.fail);
  try {
    await life.wait();
  } finally {
    clearInterval(timer);
    s.terminate();
  }
}
/** 未提供原生文件接口时显式拒绝，避免误报投递成功。 */
export function textOnly(file: unknown) {
  if (file) throw new Rejected("此平台仅支持文本，请在网页查看文件");
}
