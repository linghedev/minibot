/** 所有成员共用回顾列表，写入和其他成员的通知都触发刷新。 */
import { queryOptions, useQueryClient, useMutation } from "@tanstack/react-query";
import type { NewRetro, RetroChange } from "@minibot/protocol/api";
import { api } from "#lib/api.ts";
/** 列表含全部条目，详情可以直接从中定位。 */
export const retroQueries = {
  list: () => queryOptions({ queryKey: ["retros"], queryFn: () => api("GET /api/retros") }),
};
/** 提交完成后等列表刷新，再切换到刚创建的回顾。 */
export function useSaveRetro() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: (input: { id: string; body: RetroChange } | { body: NewRetro }) =>
      "id" in input
        ? api("PATCH /api/retros/:id", { params: { id: input.id }, body: input.body })
        : api("POST /api/retros", { body: input.body }),
    onSettled: () => client.invalidateQueries({ queryKey: retroQueries.list().queryKey }),
  });
}
