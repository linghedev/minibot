/** 历史与正文分别缓存。生成草稿每次读取最新资料。 */
import { queryOptions, useMutation, useQueryClient } from "@tanstack/react-query";
import type { WeeklyDraft } from "@minibot/protocol/api";
import { api } from "#lib/api.ts";

/** 每次回到列表时检查其他成员新保存的周报。 */
export const weeklyQueries = {
  history: () =>
    queryOptions({ queryKey: ["weekly"], queryFn: () => api("GET /api/weekly"), staleTime: 0 }),
  report: (id: string) =>
    queryOptions({
      queryKey: ["weekly", id],
      queryFn: () => api("GET /api/weekly/:id", { params: { id } }),
    }),
};

/** 预览结果只交给当前编辑器，保存成功后刷新历史。 */
export function useWeeklyActions() {
  const client = useQueryClient();
  const generate = useMutation({
    mutationFn: (start: string) => api("POST /api/weekly/draft", { body: { start } }),
  });
  const save = useMutation({
    mutationFn: (body: WeeklyDraft) => api("POST /api/weekly", { body }),
    onSuccess(report) {
      client.setQueryData(weeklyQueries.report(report.id).queryKey, report);
      void client.invalidateQueries({ queryKey: weeklyQueries.history().queryKey, exact: true });
    },
  });
  return { generate: generate.mutateAsync, save: save.mutateAsync };
}
