/** Bot 工作环境所用机器的取法。上下线由 `/ws` 的 `machine` 事件直接改缓存，见 `lib/live/events.ts`。 */
import { queryOptions } from "@tanstack/react-query";
import { api } from "#lib/api.ts";

/** 机器这一类数据的查询，直接交给 `useQuery`。 */
export const machineQueries = {
  /** 机器列表，主机排第一。 */
  list: () =>
    queryOptions({ queryKey: ["machines"] as const, queryFn: () => api("GET /api/machines") }),
};
