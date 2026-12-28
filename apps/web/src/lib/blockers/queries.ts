/** 团队阻塞共用一个缓存，状态和成员筛选留在当前页面。 */
import { queryOptions, useMutation, useQueryClient } from "@tanstack/react-query";
import type { CreateBlocker } from "@minibot/protocol/api";
import { api } from "#lib/api.ts";

/** 在线成员收到变更通知后重新取整份列表。 */
export const blockerQueries = {
  list: () =>
    queryOptions({ queryKey: ["blockers"] as const, queryFn: () => api("GET /api/blockers") }),
};

/** 从列表和对话新建后都刷新列表。 */
export function useCreateBlocker() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: (body: CreateBlocker) => api("POST /api/blockers", { body }),
    onSuccess: () => client.invalidateQueries({ queryKey: blockerQueries.list().queryKey }),
  });
}

/** 解除后按服务端时间停止计时。 */
export function useResolveBlocker() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: ({ id, result }: { id: string; result: string }) =>
      api("POST /api/blockers/:id/resolve", { params: { id }, body: { result } }),
    onSuccess: () => client.invalidateQueries({ queryKey: blockerQueries.list().queryKey }),
  });
}
