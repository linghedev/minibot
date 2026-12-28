/**
 * 例行任务的取法和改法（PRD R-7）：一个 Bot 名下的列表、启用停用、删除、立即触发。
 * 例行任务只能由 Bot 新建和修改，所以这里没有新建和编辑；Bot 改了之后 server 发 `changed: routines`，
 * `lib/live/events.ts` 作废这个 Bot 的列表，页面重新取。
 */
import type { Routine, RoutineHistoryQuery } from "@minibot/protocol/api";
import {
  infiniteQueryOptions,
  queryOptions,
  useMutation,
  useQueryClient,
} from "@tanstack/react-query";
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
  /** 历史和列表共用前缀，执行结束、设备授权变化或另一个窗口补跑时一起刷新。 */
  history: (botId: string, filter: Pick<RoutineHistoryQuery, "routineId" | "occurrence">) =>
    infiniteQueryOptions({
      queryKey: [...routineQueries.list(botId).queryKey, "history", filter] as const,
      queryFn: ({ pageParam, signal }) =>
        api("GET /api/bots/:id/routines/history", {
          params: { id: botId },
          query: { ...filter, before: pageParam, limit: 20 },
          signal,
        }),
      initialPageParam: undefined as string | undefined,
      getNextPageParam: (last) => (last.hasMore ? last.items.at(-1)?.id : undefined),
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

function makeup(id: string) {
  return api("POST /api/routine-occurrences/:id/makeup", { params: { id } });
}

/**
 * 一次性漏跑与执行记录用同一编号领取。触发消息和回复从 `/ws` 来，发生冲突时也要重新核对列表。
 * @returns 这次触发的 `fireId`
 */
export function useTriggerRoutine() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: (routine: Routine) =>
      routine.missedOnce
        ? makeup(routine.missedOnce.id)
        : api("POST /api/routines/:id/trigger", { params: { id: routine.id } }),
    onSettled: (_, _error, routine) =>
      void client.invalidateQueries({ queryKey: routineQueries.list(routine.botId).queryKey }),
  });
}

/** 只在来源有变化或首次检查失败需要说明时产生一组消息。 */
export function useCheckRoutine() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: (routine: Routine) =>
      api("POST /api/routines/:id/check", { params: { id: routine.id } }),
    onSuccess: (_, routine) =>
      void client.invalidateQueries({ queryKey: routineQueries.list(routine.botId).queryKey }),
  });
}

/** 补跑只提交原记录编号，冲突或请求中断时也重新核对是否已被领取。 */
export function useMakeupRoutine(botId: string) {
  const client = useQueryClient();
  return useMutation({
    mutationFn: makeup,
    onSettled: () => client.invalidateQueries({ queryKey: routineQueries.list(botId).queryKey }),
  });
}
