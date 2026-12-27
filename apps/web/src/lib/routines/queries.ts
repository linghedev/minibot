/**
 * 例行任务的取法和改法（PRD R-7）：一个 Bot 名下的列表、启用停用、删除、立即触发。
 * 例行任务只能由 Bot 新建和修改，所以这里没有新建和编辑；Bot 改了之后 server 发 `changed: routines`，
 * `lib/live/events.ts` 作废这个 Bot 的列表，页面重新取。
 */
import type { Routine } from "@minibot/protocol/api";
import { queryOptions, useMutation, useQueryClient } from "@tanstack/react-query";
import { api } from "#lib/api.ts";

/** 例行任务这一类数据的查询，直接交给 `useQuery`。 */
export const routineQueries = {
  /** 设备状态或授权变化时，用此前缀重新取各 Bot 的例行任务。 */
  all: () => ["routines"] as const,
  /** 一个 Bot 名下的例行任务，按创建的先后排。 */
  list: (botId: string) =>
    queryOptions({
      queryKey: [...routineQueries.all(), botId] as const,
      queryFn: () => api("GET /api/bots/:id/routines", { params: { id: botId } }),
    }),
};

/** 启用或停用。成功后直接换掉列表里的这一条。 */
export function useToggleRoutine() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: ({ id, enabled }: { id: string; enabled: boolean }) =>
      api("PATCH /api/routines/:id", { params: { id }, body: { enabled } }),
    onSuccess: (routine) =>
      client.setQueryData(routineQueries.list(routine.botId).queryKey, (list) =>
        list?.map((r) => (r.id === routine.id ? routine : r)),
      ),
  });
}

/** 删除。成功后从列表里去掉。 */
export function useDeleteRoutine() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: (routine: Routine) =>
      api("DELETE /api/routines/:id", { params: { id: routine.id } }),
    onSuccess: (_, routine) =>
      client.setQueryData(routineQueries.list(routine.botId).queryKey, (list) =>
        list?.filter((r) => r.id !== routine.id),
      ),
  });
}

/**
 * 立即触发一次。触发的消息和 Bot 的回复从 `/ws` 来；上次触发的时间和次数变了，列表重新取。
 * @returns 这次触发的 `fireId`
 */
export function useTriggerRoutine() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: (routine: Routine) =>
      api("POST /api/routines/:id/trigger", { params: { id: routine.id } }),
    onSuccess: (_, routine) =>
      void client.invalidateQueries({ queryKey: routineQueries.list(routine.botId).queryKey }),
  });
}
