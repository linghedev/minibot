/** 议程共用一份团队列表，本人提交和其他成员的实时通知都会刷新它。 */
import type { AgendaChange, CreateAgenda } from "@minibot/protocol/api";
import { queryOptions, useMutation, useQueryClient } from "@tanstack/react-query";
import { api } from "#lib/api.ts";

/** 包含已结束的会议，保留原有讨论顺序。 */
export const agendaQueries = {
  list: () =>
    queryOptions({ queryKey: ["agendas"] as const, queryFn: () => api("GET /api/agendas") }),
};

/** 等列表刷新后再打开新议程。 */
export function useAgendaActions() {
  const client = useQueryClient();
  const onSuccess = () => client.invalidateQueries({ queryKey: agendaQueries.list().queryKey });
  const create = useMutation({
    mutationFn: (body: CreateAgenda) => api("POST /api/agendas", { body }),
    onSuccess,
  });
  const change = useMutation({
    mutationFn: ({ id, body }: { id: string; body: AgendaChange }) =>
      api("PATCH /api/agendas/:id", { params: { id }, body }),
    onSuccess,
  });
  return { create: create.mutateAsync, change: change.mutateAsync };
}
