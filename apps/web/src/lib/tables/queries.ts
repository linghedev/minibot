/** 数据表一次读取整个团队的记录，写入后与其他成员一样刷新缓存。 */
import { queryOptions, useMutation, useQueryClient } from "@tanstack/react-query";
import type { TableChange } from "@minibot/protocol/api";
import { api } from "#lib/api.ts";
/** 共享查询键供网页推送作废缓存。 */
export const tableQueries = {
  list: () => queryOptions({ queryKey: ["tables"], queryFn: () => api("GET /api/tables") }),
};
/** 等待新数据到达后再切换新表。 */
export function useTableChange() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: (body: TableChange) => api("POST /api/tables", { body }),
    onSuccess: () => client.invalidateQueries({ queryKey: tableQueries.list().queryKey }),
  });
}
