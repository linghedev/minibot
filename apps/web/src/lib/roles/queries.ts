/** 分工目录供对话和分工页共享，待办只在打开分工页时加载。 */
import { queryOptions } from "@tanstack/react-query";
import { api } from "#lib/api.ts";

/** 目录和未完成待办分别刷新。 */
export const roleQueries = {
  list: () => queryOptions({ queryKey: ["roles"], queryFn: () => api("GET /api/roles") }),
  pending: () =>
    queryOptions({ queryKey: ["roleHandoffs"], queryFn: () => api("GET /api/role-handoffs") }),
};
