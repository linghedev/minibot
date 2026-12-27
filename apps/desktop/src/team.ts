/**
 * 主进程在打开团队页前检查用户填写的站点，之后只允许站内导航。
 * 健康检查走调用方的网络会话，不带成员凭证，也不把远端响应或底层错误直接交给界面。
 */
import { once } from "node:events";
import { isIPv4 } from "node:net";
import { z } from "zod";

const addressSchema = z
  .string()
  .max(2048)
  .regex(/^[^\p{Cc}\p{Cf}]*$/u)
  .trim()
  .regex(/^https:\/\/[^/?#]+\/?$/i);
const healthSchema = z.object({ ok: z.literal(true) });
const MAX_HEALTH_BYTES = 4096;
const INVALID_SITE = "未找到 minibot 服务，请核对团队地址。";

/** 返回规范化的 HTTPS 根地址。原文中含凭证、路径、查询或片段时返回 undefined。 */
export function normalizeOrigin(input: unknown): string | undefined {
  const address = addressSchema.safeParse(input);
  return address.success ? parseHttpsUrl(address.data)?.origin : undefined;
}

/** 解析站内外 HTTPS 链接，拒绝账号、控制字符、反斜线和不明确的主机地址。 */
export function parseHttpsUrl(raw: string): URL | undefined {
  // URL 会删除空的账号字段和转换数字地址，先核对原文再解析端口、IPv6 和国际化域名。
  const match = /^https:\/\/(\[[\da-f:.]+\]|[^\s/?#@%:\\]+)(?::\d{1,5})?(?=[/?#]|$)/i.exec(raw);
  if (!match || /[\\\p{Cc}\p{Cf}]/u.test(raw)) return undefined;
  const url = URL.parse(raw);
  if (!url || url.port === "0" || url.username || url.password) return undefined;
  const host = url.hostname;
  if (isIPv4(host) && match[1] !== host) return undefined;
  if (!host.startsWith("[")) {
    const labels = host.replace(/\.$/, "").split(".");
    if (
      host.length > 253 ||
      labels.some((label) => !/^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/.test(label))
    )
      return undefined;
  }
  return url;
}

/** 只放行与已确认的站点同源的 HTTPS 地址，站内路径、查询和片段可以变化。 */
export function isTeamUrl(url: string, origin: string): boolean {
  return parseHttpsUrl(url)?.origin === origin;
}

async function healthy(origin: string, request: typeof fetch, signal: AbortSignal) {
  const target = origin + "/api/health";
  const response = await request(target, {
    method: "GET",
    credentials: "omit",
    cache: "no-store",
    redirect: "manual",
    headers: { accept: "application/json" },
    signal,
  });
  const reader = response.body?.getReader();
  if (!reader) return false;
  const cancel = () => {
    void reader.cancel().catch(() => {
      // 连接中断时流已关闭，保留触发取消的原始结果。
    });
  };
  signal.addEventListener("abort", cancel, { once: true });
  try {
    if (
      signal.aborted ||
      response.status !== 200 ||
      response.redirected ||
      (response.url && response.url !== target) ||
      !/^application\/json(?:\s*;|$)/i.test(response.headers.get("content-type") ?? "") ||
      Number(response.headers.get("content-length")) > MAX_HEALTH_BYTES
    )
      return false;
    // 分块传输和解压后的实际大小可能与响应头不同。
    const buffer = Buffer.alloc(MAX_HEALTH_BYTES);
    let size = 0;
    for (;;) {
      const chunk = await reader.read();
      if (chunk.done) break;
      if (size + chunk.value.length > MAX_HEALTH_BYTES) return false;
      buffer.set(chunk.value, size);
      size += chunk.value.length;
    }
    try {
      const value: unknown = JSON.parse(buffer.toString("utf8", 0, size));
      return healthSchema.safeParse(value).success;
    } catch {
      return false;
    }
  } finally {
    signal.removeEventListener("abort", cancel);
    cancel();
  }
}

// Electron 用错误消息表示网络错误，Node 的 fetch 还可能把错误码放在 cause 里。
function connectionError(error: unknown, cancelled: boolean, timedOut: boolean) {
  if (cancelled) return new Error("已取消连接。");
  const errors = error instanceof Error ? [error, error.cause] : [error];
  const detail = errors.flatMap((item) => {
    if (!item || typeof item !== "object") return [];
    return ["message" in item && item.message, "code" in item && item.code];
  });
  const reason = detail.filter((item) => typeof item === "string").join(" ");
  if (timedOut || /TIMED?_?OUT/i.test(reason)) return new Error("连接超时，请检查网络后重试。");
  if (/CERT_|CERTIFICATE|SELF_SIGNED|UNABLE_TO_VERIFY_LEAF_SIGNATURE/i.test(reason))
    return new Error("无法验证团队站点的证书，请核对地址或联系管理员。");
  if (/redirect/i.test(reason)) return new Error(INVALID_SITE);
  return new Error("无法连接团队站点，请检查网络或地址后重试。");
}

/** 在八秒内确认站点提供 minibot 健康接口。失败或取消时抛出的消息可直接展示。 */
export async function probeTeam(
  origin: string,
  request: typeof fetch,
  signal: AbortSignal,
): Promise<void> {
  if (!origin || normalizeOrigin(origin) !== origin) throw new Error("请填写团队的 HTTPS 根地址。");
  const timeout = AbortSignal.timeout(8000);
  const stop = AbortSignal.any([signal, timeout]);
  let ok: boolean;
  try {
    stop.throwIfAborted();
    // 请求库尚未返回响应头时也要及时结束，防止一次连接阻塞后续重试。
    const cancelled = once(stop, "abort").then(() => false);
    ok = await Promise.race([healthy(origin, request, stop), cancelled]);
    stop.throwIfAborted();
  } catch (error) {
    throw connectionError(error, signal.aborted, timeout.aborted);
  }
  if (!ok) throw new Error(INVALID_SITE);
}
