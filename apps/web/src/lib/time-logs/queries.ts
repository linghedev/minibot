/** 团队工时共用一份列表，写操作成功后主动刷新，其他会话由推送刷新。 */
import type { TimeLogBody } from "@minibot/protocol/api";
import { queryOptions, useMutation, useQueryClient } from "@tanstack/react-query";
import { api } from "#lib/api.ts";
/** 筛选在网页完成，所有范围共用这个键。 */
export const timeLogQueries = {
  list: () =>
    queryOptions({
      queryKey: ["time-logs"],
      queryFn: ({ signal }) => api("GET /api/time-logs", { signal }),
    }),
};
/** 有编号时更新已有记录，只有编号时删除。 */
export function useWriteTimeLog() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: (change: { body: TimeLogBody; id?: string } | { id: string; body?: never }) => {
      if (!change.body) return api("DELETE /api/time-logs/:id", { params: { id: change.id } });
      return change.id
        ? api("PUT /api/time-logs/:id", { params: { id: change.id }, body: change.body })
        : api("POST /api/time-logs", { body: change.body });
    },
    onSuccess: () => client.invalidateQueries({ queryKey: timeLogQueries.list().queryKey }),
  });
}
