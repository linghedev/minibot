/** 迭代列表包含事项，写入成功后和其他成员一样重新读取进度。 */
import type { SprintInput, SprintItemInput, SprintStatusChange } from "@minibot/protocol/api";
import { queryOptions, useMutation, useQueryClient } from "@tanstack/react-query";
import { api } from "#lib/api.ts";
/** 所有日期分组共用同一份缓存。 */
export const sprintQueries = {
  list: () =>
    queryOptions({
      queryKey: ["sprints"] as const,
      queryFn: ({ signal }) => api("GET /api/sprints", { signal }),
    }),
};
/** 等待列表刷新后再关闭表单或恢复状态选择。 */
export function useSprintActions() {
  const client = useQueryClient();
  const onSuccess = () => client.invalidateQueries({ queryKey: sprintQueries.list().queryKey });
  const create = useMutation({
    mutationFn: (body: SprintInput) => api("POST /api/sprints", { body }),
    onSuccess,
  });
  const add = useMutation({
    mutationFn: (body: SprintItemInput) => api("POST /api/sprint-items", { body }),
    onSuccess,
  });
  const update = useMutation({
    mutationFn: (body: SprintStatusChange) => api("PATCH /api/sprint-items", { body }),
    onSuccess,
  });
  return { create: create.mutateAsync, add: add.mutateAsync, update: update.mutateAsync };
}
