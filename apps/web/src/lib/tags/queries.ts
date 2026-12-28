/** 仅在团队标签页加载完整索引。提交后同步本地列表，其他成员通过推送刷新。 */
import type { TagChange } from "@minibot/protocol/api";
import { queryOptions, useMutation, useQueryClient } from "@tanstack/react-query";
import { api } from "#lib/api.ts";

/** 回到标签页时重新读取原文标题和可用的定位信息。 */
export const tagLibrary = queryOptions({
  queryKey: ["tags"] as const,
  queryFn: () => api("GET /api/tags"),
  staleTime: 0,
});

/** 等列表更新后再允许下一次切换。 */
export function useTagChange() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: (body: TagChange) => api("POST /api/tags", { body }),
    onSuccess: () => client.invalidateQueries({ queryKey: tagLibrary.queryKey }),
  });
}
