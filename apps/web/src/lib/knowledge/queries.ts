/** 列表含绑定，文档正文按需读取。写入成功后立即刷新，其他成员由推送触发刷新。 */
import type { KnowledgeInput } from "@minibot/protocol/api";
import { queryOptions, useMutation, useQueryClient } from "@tanstack/react-query";
import { api } from "#lib/api.ts";

/** 文档不可编辑，片段按文档编号缓存。 */
export const knowledgeQueries = {
  list: () =>
    queryOptions({ queryKey: ["knowledge"] as const, queryFn: () => api("GET /api/knowledge") }),
  chunks: (id: string) =>
    queryOptions({
      queryKey: ["knowledge", "chunks", id],
      queryFn: () => api("GET /api/knowledge/documents/:id", { params: { id } }),
    }),
};

/** 修改后等目录刷新再关闭表单。 */
export function useKnowledgeActions() {
  const client = useQueryClient();
  const onSuccess = () =>
    client.invalidateQueries({ queryKey: knowledgeQueries.list().queryKey, exact: true });
  const create = useMutation({
    mutationFn: (name: string) => api("POST /api/knowledge", { body: { name } }),
    onSuccess,
  });
  const add = useMutation({
    mutationFn: ({ id, body }: { id: string; body: KnowledgeInput }) =>
      api("POST /api/knowledge/:id/documents", { params: { id }, body }),
    onSuccess,
  });
  const bind = useMutation({
    mutationFn: ({ id, botId, bound }: { id: string; botId: string; bound: boolean }) =>
      api("PATCH /api/knowledge/:id/bindings", { params: { id }, body: { botId, bound } }),
    onSuccess,
  });
  const remove = useMutation({
    mutationFn: (id: string) => api("DELETE /api/knowledge/documents/:id", { params: { id } }),
    onSuccess,
  });
  return { create, add, bind, remove };
}
