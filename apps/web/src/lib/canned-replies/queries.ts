/** 常用回复按团队整体取回，管理和插入共用缓存。 */
import type { CannedReplyBody } from "@minibot/protocol/api";
import { queryOptions, useMutation, useQueryClient } from "@tanstack/react-query";
import { api } from "#lib/api.ts";

/** 收到团队变更事件时作废同一个列表。 */
export const cannedRepliesQuery = queryOptions({
  queryKey: ["canned-replies"],
  queryFn: () => api("GET /api/canned-replies"),
});

/** 本地操作完成后立即刷新，断线时也能看到自己的改动。 */
export function useReplyActions() {
  const client = useQueryClient();
  const onSuccess = () => client.invalidateQueries({ queryKey: cannedRepliesQuery.queryKey });
  const save = useMutation({
    mutationFn: ({ body, id }: { body: CannedReplyBody; id: string | undefined }) =>
      id
        ? api("PUT /api/canned-replies/:id", { params: { id }, body })
        : api("POST /api/canned-replies", { body }),
    onSuccess,
  });
  const remove = useMutation({
    mutationFn: (id: string) => api("DELETE /api/canned-replies/:id", { params: { id } }),
    onSuccess,
  });
  return {
    save: (body: CannedReplyBody, id?: string) => save.mutateAsync({ body, id }),
    remove: remove.mutateAsync,
  };
}
