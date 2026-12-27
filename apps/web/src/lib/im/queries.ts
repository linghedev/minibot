/** 聊天软件向导和收发记录。凭证和绑定码不放进请求缓存，扫码只轮询本次授权。 */
import { queryOptions } from "@tanstack/react-query";
import type { ImCredentials, ScanPlatform } from "@minibot/protocol/api";
import { api } from "#lib/api.ts";

/** 只有向导和历史面板打开时才定时查询。 */
export const imQueries = {
  apps: () => queryOptions({ queryKey: ["im-apps"] as const, queryFn: () => api("GET /api/im") }),
  scan: (id: string) =>
    queryOptions({
      queryKey: ["im-scan", id] as const,
      queryFn: () => api("POST /api/im/scan/:id", { params: { id } }),
      retry: false,
      gcTime: 0,
      enabled: !!id,
      refetchInterval: (query) => (query.state.error || query.state.data?.app ? false : 2000),
    }),
  receipts: (id: string) =>
    queryOptions({
      queryKey: ["im-receipts", id] as const,
      queryFn: () => api("GET /api/im/bots/:id/receipts", { params: { id } }),
    }),
  history: (id: string) =>
    queryOptions({
      queryKey: ["im-history", id] as const,
      queryFn: () => api("GET /api/im/places/:id/history", { params: { id } }),
      enabled: !!id,
      staleTime: 0,
      refetchInterval: 5000,
    }),
};
/** 操作由页面发起，成功后按需刷新配置或原消息的发送记录。 */
export const imActions = {
  save: (id: string, body: ImCredentials) => api("POST /api/im/bots/:id", { params: { id }, body }),
  scan: (id: string, platform: ScanPlatform) =>
    api("POST /api/im/bots/:id/scan", { params: { id }, body: { platform } }),
  verify: (id: string, pin: string) =>
    api("POST /api/im/scan/:id/verify", { params: { id }, body: { pin } }),
  cancel: (id: string) => api("DELETE /api/im/scan/:id", { params: { id } }),
  code: (id: string) => api("POST /api/im/apps/:id/code", { params: { id } }),
  approve: (id: string, approved: boolean) =>
    api("PUT /api/im/places/:id", { params: { id }, body: { approved } }),
  disconnect: (id: string) => api("DELETE /api/im/apps/:id", { params: { id } }),
  unbind: (id: string) => api("DELETE /api/im/apps/:id/binding", { params: { id } }),
  reply: (id: string, text: string, requestId: string) =>
    api("POST /api/im/messages/:id/reply", { params: { id }, body: { text, requestId } }),
  retry: (id: string) => api("POST /api/im/deliveries/:id/retry", { params: { id } }),
};
