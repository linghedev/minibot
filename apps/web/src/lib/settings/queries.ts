/**
 * 全团队的设置和模型 provider 的取法和改法（PRD M-3、M-5、R-3）。
 * 接入一个 provider 是一个多步的过程，不在这里，见 `use-model-login.ts`。
 */
import type { UpdateSettingsBody } from "@minibot/protocol/api";
import { queryOptions, useMutation, useQueryClient } from "@tanstack/react-query";
import { api } from "#lib/api.ts";

/** 设置这一类数据的查询，每一项直接交给 `useQuery`。 */
export const settingsQueries = {
  /** 设置：默认模型、默认时区、加入密钥、机器连 server 用的地址。 */
  settings: () =>
    queryOptions({ queryKey: ["settings"] as const, queryFn: () => api("GET /api/settings") }),
  /** pi 支持的全部 provider 和各自是否已接入。 */
  providers: () =>
    queryOptions({ queryKey: ["providers"] as const, queryFn: () => api("GET /api/providers") }),
};

/** 改团队设置。成功后缓存换成 server 返回的设置。 */
export function useUpdateSettings() {
  const client = useQueryClient();
  return useMutation({
    // 请求可能带有新的 API 密钥，提交后不保留无人观察的请求参数。
    gcTime: 0,
    mutationFn: (body: UpdateSettingsBody) => api("PATCH /api/settings", { body }),
    onSuccess: (settings) => client.setQueryData(settingsQueries.settings().queryKey, settings),
  });
}

/** 退出一个 provider。默认模型是它的模型时会被一并清空，所以设置也重新取。 */
export function useDisconnectProvider() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: (id: string) => api("POST /api/providers/:id/logout", { params: { id } }),
    onSuccess: () =>
      Promise.all([
        client.invalidateQueries({ queryKey: settingsQueries.providers().queryKey }),
        client.invalidateQueries({ queryKey: settingsQueries.settings().queryKey }),
      ]),
  });
}
