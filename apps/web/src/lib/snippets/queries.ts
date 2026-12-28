/** 片段列表由团队共享，写入后主动刷新当前会话。 */
import { queryOptions, useMutation, useQueryClient } from "@tanstack/react-query";
import type { CreateSnippetBody } from "@minibot/protocol/api";
import { api } from "#lib/api.ts";

/** 小团队按需读取全文，在页面内搜索。 */
export const snippetQueries = {
  list: () =>
    queryOptions({ queryKey: ["snippets"] as const, queryFn: () => api("GET /api/snippets") }),
};

/** 新建和编辑共用表单，编辑时来源不可变。 */
export function useSaveSnippet() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: ({ body, id }: { body: CreateSnippetBody; id?: string | undefined }) =>
      id
        ? api("PUT /api/snippets/:id", { params: { id }, body })
        : api("POST /api/snippets", { body }),
    onSuccess: () => client.invalidateQueries(snippetQueries.list()),
  });
}
/** 删除后所有成员都无法再查看片段。 */
export function useRemoveSnippet() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: (id: string) => api("DELETE /api/snippets/:id", { params: { id } }),
    onSuccess: () => client.invalidateQueries(snippetQueries.list()),
  });
}
