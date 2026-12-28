/** 草稿按原消息查询。确认和推翻后重新读取列表，避免沿用过期的替代关系。 */
import type { DecisionInput } from "@minibot/protocol/api";
import { queryOptions, useMutation, useQueryClient } from "@tanstack/react-query";
import { api } from "#lib/api.ts";

/** 重新进入列表时检查其他成员的修改。 */
export const decisionQueries = {
  list: () =>
    queryOptions({
      queryKey: ["decisions"],
      queryFn: () => api("GET /api/decisions"),
      staleTime: 0,
      refetchInterval: 30000,
    }),
  draft: (id: string) =>
    queryOptions({
      queryKey: ["decisionDraft", id],
      queryFn: () => api("GET /api/decisions/draft/:id", { params: { id } }),
      gcTime: 0,
    }),
};
/** 两种写操作都等列表刷新后再结束。 */
export function useDecisionActions() {
  const client = useQueryClient();
  const onSuccess = () => client.invalidateQueries({ queryKey: decisionQueries.list().queryKey });
  const confirm = useMutation({
    mutationFn: (body: DecisionInput) => api("POST /api/decisions", { body }),
    onSuccess,
  });
  const replace = useMutation({
    mutationFn: ({ id, replacedBy }: { id: string; replacedBy: string }) =>
      api("POST /api/decisions/:id/replace", { params: { id }, body: { replacedBy } }),
    onSuccess,
  });
  return { confirm, replace };
}
