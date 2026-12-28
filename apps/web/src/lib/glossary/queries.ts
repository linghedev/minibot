/** 对话和术语表共用缓存。其他成员的改动定期重取。 */
import type { TermInput } from "@minibot/protocol/api";
import { queryOptions, useMutation, useQueryClient } from "@tanstack/react-query";
import { api } from "#lib/api.ts";

/** 登录后才加载。 */
export const termQuery = queryOptions({
  queryKey: ["glossary"],
  queryFn: () => api("GET /api/glossary"),
  refetchInterval: 60000,
});

/** 写入后同时刷新对话里的解释。 */
export function useWriteTerm() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: async (
      request: { id?: string; body: TermInput } | { id: string; body?: never },
    ) => {
      const { id, body } = request;
      if (!body) await api("DELETE /api/glossary/:id", { params: { id } });
      else if (id) await api("PATCH /api/glossary/:id", { params: { id }, body });
      else await api("POST /api/glossary", { body });
    },
    onSuccess: () => client.invalidateQueries({ queryKey: termQuery.queryKey }),
  });
}
