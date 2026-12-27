/**
 * 设备数据含有所有者才能看到的内容。每个查询键带成员 id，断开实时连接或离开账号时丢弃这一类缓存。
 * 写请求只把结果交给当前界面，不把配对码或授权参数放进 mutation 缓存。
 */
import type { Api, DeviceRequest, SessionState } from "@minibot/protocol/api";
import { type QueryClient, queryOptions } from "@tanstack/react-query";
import { accountQueries } from "#lib/account/queries.ts";
import { api } from "#lib/api.ts";
import { isUnauthorized } from "#lib/errors.ts";
import { routineQueries } from "#lib/routines/queries.ts";

/** 实时连接核对过的登录成员。断线时 signal 立即中止该连接发起的写请求。 */
export type DeviceConnection = { memberId: string; generation: number; signal: AbortSignal };

/** 设备数据的成员范围和对应查询。所有请求都禁用浏览器的 HTTP 缓存。 */
export const deviceQueries = {
  all: () => ["devices"] as const,
  scope: (memberId: string) => [...deviceQueries.all(), memberId] as const,
  list: (memberId: string) =>
    queryOptions({
      queryKey: [...deviceQueries.scope(memberId), "list"] as const,
      queryFn: ({ signal }) => api("GET /api/devices", { signal, cache: "no-store" }),
    }),
  requests: (memberId: string) =>
    queryOptions({
      queryKey: [...deviceQueries.scope(memberId), "requests"] as const,
      queryFn: ({ signal }) => api("GET /api/device-requests", { signal, cache: "no-store" }),
    }),
  grants: (memberId: string, id: string) =>
    queryOptions({
      queryKey: [...deviceQueries.scope(memberId), id, "grants"] as const,
      queryFn: ({ signal }) =>
        api("GET /api/devices/:id/grants", { params: { id }, signal, cache: "no-store" }),
    }),
  records: (memberId: string, id: string) =>
    queryOptions({
      queryKey: [...deviceQueries.scope(memberId), id, "records"] as const,
      queryFn: ({ signal }) =>
        api("GET /api/devices/:id/records", { params: { id }, signal, cache: "no-store" }),
    }),
};

/** 丢弃当前账号及旧账号的私有设备数据，取消正在取的响应。 */
export function clearDeviceQueries(client: QueryClient): void {
  client.removeQueries({ queryKey: deviceQueries.all() });
}

/** 避免已有请求在权限变化后用旧响应盖回缓存。 */
export async function refreshDeviceQueries(
  client: QueryClient,
  queryKey: readonly unknown[],
): Promise<void> {
  // 取消和标记作废在同一轮执行，连续收到事件时最后一次重取会看到最终状态。
  void client.cancelQueries({ queryKey });
  await client.invalidateQueries({ queryKey });
}

/** 只从仍有效的设备连接提交修改。配对接口的响应由打开的配对弹窗持有。 */
export async function deviceChange<T>(
  client: QueryClient,
  connection: DeviceConnection,
  change: (request: { signal: AbortSignal; cache: "no-store" }) => Promise<T>,
): Promise<T> {
  const sessionKey = accountQueries.session().queryKey;
  const checkConnection = () => {
    const session = client.getQueryData<SessionState>(sessionKey);
    if (
      connection.signal.aborted ||
      session?.state !== "signedIn" ||
      session.member.id !== connection.memberId
    )
      throw new Error("登录状态或连接已变化，请重试。");
  };
  checkConnection();
  try {
    const result = await change({ signal: connection.signal, cache: "no-store" });
    checkConnection();
    return result;
  } catch (error) {
    if (!connection.signal.aborted && isUnauthorized(error))
      client.setQueryData<SessionState>(sessionKey, (session) =>
        session?.state === "signedIn" && session.member.id === connection.memberId
          ? { state: "signedOut" }
          : session,
      );
    throw error;
  }
}

/** 决定只绑定原请求版本。成功后立即从两个入口移除待确认详情。 */
export async function decideDeviceRequest(
  client: QueryClient,
  connection: DeviceConnection,
  request: Pick<DeviceRequest, "id" | "version">,
  decision: Api["POST /api/device-requests/:id/decision"]["body"]["decision"],
): Promise<void> {
  const key = deviceQueries.requests(connection.memberId).queryKey;
  try {
    await deviceChange(client, connection, (options) =>
      api("POST /api/device-requests/:id/decision", {
        ...options,
        params: { id: request.id },
        body: { version: request.version, decision },
      }),
    );
    void client.cancelQueries({ queryKey: key });
    client.setQueryData(key, (requests: DeviceRequest[] | undefined) =>
      requests?.filter(({ id }) => id !== request.id),
    );
  } finally {
    if (!connection.signal.aborted) {
      void client.invalidateQueries({ queryKey: key });
      void client.invalidateQueries({ queryKey: routineQueries.all() });
    }
  }
}
