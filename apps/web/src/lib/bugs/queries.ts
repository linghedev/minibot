/** 团队缺陷共享同一份缓存，筛选在本地完成。 */
import type { CreateBug, UpdateBug } from "@minibot/protocol/api";
import { queryOptions, useMutation, useQueryClient } from "@tanstack/react-query";
import { api } from "#lib/api.ts";

/** 缺陷变更时重新获取最新列表。 */
export const bugQueries = {
  list: () =>
    queryOptions({
      queryKey: ["bugs"] as const,
      queryFn: ({ signal }) => api("GET /api/bugs", { signal }),
    }),
};

/** 保存成功后等列表刷新再关闭表单。 */
export function useSaveBug() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: (change: { id: string; body: UpdateBug } | { body: CreateBug }) =>
      "id" in change
        ? api("PATCH /api/bugs/:id", { params: { id: change.id }, body: change.body })
        : api("POST /api/bugs", { body: change.body }),
    onSuccess: () => client.invalidateQueries({ queryKey: bugQueries.list().queryKey }),
  });
}
