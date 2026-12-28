/** 小团队一次读取全部待办及子任务，写入后与其他成员的实时通知共用缓存键。 */
import { queryOptions, useQueryClient } from "@tanstack/react-query";
import type { SubtaskBody, SubtaskPatch } from "@minibot/protocol/api";
import { api } from "#lib/api.ts";

/** 已完成条目也参与进度计算，筛选留在页面内。 */
export const todoQueries = {
  list: () =>
    queryOptions({
      queryKey: ["todos"] as const,
      queryFn: ({ signal }) => api("GET /api/todos", { signal }),
    }),
};

/** 等清单刷新后再结束操作，断线时也能看到自己的修改。 */
export function useTodoActions() {
  const client = useQueryClient();
  async function refresh<T>(request: Promise<T>) {
    const result = await request;
    await client.invalidateQueries({ queryKey: todoQueries.list().queryKey });
    return result;
  }
  return {
    create: (title: string) => refresh(api("POST /api/todos", { body: { title } })),
    add: (id: string, body: SubtaskBody) =>
      refresh(api("POST /api/todos/:id/subtasks", { params: { id }, body })),
    edit: (id: string, body: SubtaskPatch) =>
      refresh(api("PATCH /api/subtasks/:id", { params: { id }, body })),
    remove: (id: string) => refresh(api("DELETE /api/subtasks/:id", { params: { id } })),
  };
}
