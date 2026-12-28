/** 值班变更由站内事件同步。定时重取让跨过团队午夜的页面更新今天的日期。 */
import type { OncallChange } from "@minibot/protocol/api";
import { queryOptions, useMutation, useQueryClient } from "@tanstack/react-query";
import { api } from "#lib/api.ts";

/** 全团队共享，个人筛选只影响班次列表。 */
export const oncallQueries = {
  list: () =>
    queryOptions({
      queryKey: ["oncall"] as const,
      queryFn: () => api("GET /api/oncall"),
      refetchInterval: 60000,
    }),
};
/** 等待当前页面刷新后再结束表单提交。 */
export function useChangeOncall() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: (body: OncallChange) => api("POST /api/oncall", { body }),
    onSuccess: () => client.invalidateQueries({ queryKey: oncallQueries.list().queryKey }),
  });
}
