/** 主进程从团队的 Cookie 分区发起固定 API 请求。只返回校验过的身份、配对码或设备管理结果。 */
import type { DeviceCapability } from "@minibot/protocol";
import { updateDeviceSchema } from "@minibot/protocol/api";
import type { Session } from "electron";
import { z } from "zod";
import { normalizeOrigin } from "./team.ts";

const member = z.object({
  id: z.uuid(),
  name: z.string().regex(/^[^\p{Cc}\p{Cf}\p{Zl}\p{Zp}]{1,128}$/u),
  email: z.string().regex(/^[^\p{Cc}\p{Cf}\p{Zl}\p{Zp}]{1,320}$/u),
});
const signedIn = z.object({ state: z.literal("signedIn"), member });
const pairing = z.object({
  code: z.base64url().length(43),
  expiresAt: z.number(),
  serverUrl: z.string(),
});
const cookieName = "minibot_session";

/** 只响应认证 Cookie 的变化。重复通知由调用方重新核对实际会话。 */
export function watchDeviceAccount(partition: Session, change: () => void): () => void {
  const listener = (_event: Electron.Event, cookie: Electron.Cookie) => {
    if (cookie.name === cookieName) change();
  };
  partition.cookies.on("changed", listener);
  return () => partition.cookies.off("changed", listener);
}

async function request(
  partition: Session,
  origin: string,
  path: string,
  method: "GET" | "POST" | "DELETE" | "PATCH",
  signal: AbortSignal,
  body?: z.infer<typeof updateDeviceSchema>,
) {
  if (normalizeOrigin(origin) !== origin || process.env.NODE_TLS_REJECT_UNAUTHORIZED === "0")
    throw new Error("团队地址不可用。");
  const url = origin + path;
  const cookies = await partition.cookies.get({ url, name: cookieName });
  const token = cookies.length === 1 && cookies[0]?.httpOnly && cookies[0].value;
  if (!token || !/^[\w-]{43}$/.test(token)) return undefined;

  // 通过独立网络会话发送浏览器的成员 Cookie，避免受团队页缓存或 Service Worker 控制。
  const response = await fetch(url, {
    method,
    signal: AbortSignal.any([signal, AbortSignal.timeout(6500)]),
    redirect: "error",
    headers: {
      accept: "application/json",
      origin,
      cookie: cookieName + "=" + token,
      ...(body && { "content-type": "application/json" }),
    },
    ...(body && { body: JSON.stringify(body) }),
  });
  if (method === "DELETE") {
    await response.body?.cancel();
    return response.status;
  }
  if (
    response.status !== 200 ||
    !/^application\/json(?:;|$)/i.test(response.headers.get("content-type") ?? "")
  ) {
    await response.body?.cancel();
    return undefined;
  }
  const reader = response.body?.getReader();
  if (!reader) return undefined;
  const chunks: Uint8Array[] = [];
  let length = 0;
  try {
    for (;;) {
      const chunk = await reader.read();
      if (chunk.done) break;
      length += chunk.value.length;
      if (length > 4096) return undefined;
      chunks.push(chunk.value);
    }
    return JSON.parse(Buffer.concat(chunks).toString("utf8")) as unknown;
  } finally {
    await reader.cancel().catch(() => {
      // 网络超时或流已经结束时无需再取消。
    });
  }
}

/** 只对刚完成配对的第一版策略申请共享。若网页已修改策略或未收到回执，交给成员核对，不重试。 */
export async function shareNewDevice(
  partition: Session,
  origin: string,
  id: string,
  enabled: DeviceCapability[],
  signal: AbortSignal,
): Promise<boolean> {
  const path = "/api/devices/" + z.uuid().parse(id);
  const body = updateDeviceSchema.parse({ version: 1, shared: true, paused: false, enabled });
  const result = await request(partition, origin, path, "PATCH", signal, body);
  return z.object({ id: z.literal(id), shared: z.literal(true) }).safeParse(result).success;
}

/** 无有效 Cookie 或成员身份时返回 undefined。网络错误交给调用方暂停处理。 */
export async function currentDeviceAccount(
  partition: Session,
  origin: string,
  signal: AbortSignal,
) {
  return signedIn.safeParse(await request(partition, origin, "/api/session", "GET", signal)).data
    ?.member;
}

/** 配对码仅供主进程私有通道使用，禁止返回给页面。 */
export async function pairDeviceAccount(partition: Session, origin: string, signal: AbortSignal) {
  const value = pairing.safeParse(
    await request(partition, origin, "/api/devices/pair", "POST", signal),
  );
  if (!value.success || value.data.serverUrl !== origin || value.data.expiresAt <= Date.now())
    throw new Error("团队没有返回可用的配对码。请检查团队设备设置。");
  return value.data.code;
}

/** 用于配对尚未落盘的异常恢复。调用前须重新核对当前成员。 */
export async function removeDeviceAccount(
  partition: Session,
  origin: string,
  id: string,
  signal: AbortSignal,
) {
  const status = await request(
    partition,
    origin,
    "/api/devices/" + z.uuid().parse(id),
    "DELETE",
    signal,
  );
  return status === 200 || status === 404;
}
