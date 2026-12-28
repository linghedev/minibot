/** 看板的所有筛选共用团队列表。写入后主动刷新，断线时也能显示自己的修改。 */
import type { TodoBody } from "@minibot/protocol/api";
import { queryOptions, useMutation, useQueryClient } from "@tanstack/react-query";
import { api } from "#lib/api.ts";

/** 网页收到看板变更通知时按同一个键重新读取。 */
export const todoQueries = {
  list: () => queryOptions({ queryKey: ["todos"], queryFn: () => api("GET /api/todos") }),
};

/** 新建、编辑、移动和派发都等列表刷新后再关闭操作界面。 */
export function useTodos() {
  const client = useQueryClient();
  const onSuccess = () => client.invalidateQueries({ queryKey: todoQueries.list().queryKey });
  const save = useMutation({
    onSuccess,
    mutationFn: ({ id, body }: { id: string | undefined; body: TodoBody }) =>
      id ? api("PUT /api/todos/:id", { params: { id }, body }) : api("POST /api/todos", { body }),
  });
  const move = useMutation({
    onSuccess,
    mutationFn: ({ id, status }: { id: string; status: TodoBody["status"] }) =>
      api("PATCH /api/todos/:id", { params: { id }, body: { status } }),
  });
  const send = useMutation({
    onSuccess,
    mutationFn: ({ id, botId }: { id: string; botId: string }) =>
      api("POST /api/todos/:id/dispatch", { params: { id }, body: { botId } }),
  });
  return { save: save.mutateAsync, move: move.mutateAsync, send: send.mutateAsync };
}
