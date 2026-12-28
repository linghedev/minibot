/** 团队待办列表定期读取其他成员的更改，执行期间缩短刷新间隔。 */
import type { ChatTaskTodoDraft, ChatTaskTodoEdit } from "@minibot/protocol/api";
import { queryOptions, useMutation, useQueryClient } from "@tanstack/react-query";
import { api } from "#lib/api.ts";

/** 执行结果由服务端根据任务编号写回。 */
export const chatTaskTodoList = queryOptions({
  queryKey: ["chatTaskTodos"],
  queryFn: () => api("GET /api/chat-todos"),
  refetchInterval: (q) => (q.state.data?.some((t) => t.running) ? 2000 : 15000),
});

/** 保存整批草稿后作废列表。 */
export function useCreateChatTaskTodos() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: (items: ChatTaskTodoDraft[]) => api("POST /api/chat-todos", { body: { items } }),
    onSuccess: () => client.invalidateQueries(chatTaskTodoList),
  });
}
/** 手动编辑和派发分开提交，避免编辑时误触发执行。 */
export function useChangeChatTaskTodo() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: ({ id, body }: { id: string; body: ChatTaskTodoEdit | { botId: string } }) =>
      "botId" in body
        ? api("POST /api/chat-todos/:id/execute", { params: { id }, body })
        : api("PATCH /api/chat-todos/:id", { params: { id }, body }),
    onSuccess: () => client.invalidateQueries(chatTaskTodoList),
  });
}
