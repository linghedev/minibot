/** 事故页面和实时事件共用列表缓存，筛选在本地进行。 */
import type { CreateIncident, IncidentAction } from "@minibot/protocol/api";
import { queryOptions, useMutation, useQueryClient } from "@tanstack/react-query";
import { api } from "#lib/api.ts";

/** 历史和时间线一起加载。 */
export const incidentQueries = {
  list: () =>
    queryOptions({
      queryKey: ["incidents"] as const,
      queryFn: ({ signal }) => api("GET /api/incidents", { signal }),
    }),
};

/** 写入后等列表刷新，避免同时追加时旧响应覆盖其他成员的记录。 */
export function useIncidentChanges() {
  const client = useQueryClient();
  const onSuccess = () => client.invalidateQueries({ queryKey: incidentQueries.list().queryKey });
  const create = useMutation({
    mutationFn: (body: CreateIncident) => api("POST /api/incidents", { body }),
    onSuccess,
  });
  const append = useMutation({
    mutationFn: ({ id, body }: { id: string; body: IncidentAction }) =>
      api("POST /api/incidents/:id/actions", { params: { id }, body }),
    onSuccess,
  });
  return { create: create.mutateAsync, append: append.mutateAsync };
}
