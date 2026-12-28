/** 每个日期单独缓存，未指定日期的页面定期确认团队是否已经跨日。 */
import type { StandupBody } from "@minibot/protocol/api";
import { queryOptions, useMutation, useQueryClient } from "@tanstack/react-query";
import { api } from "#lib/api.ts";

/** 团队时区或站会变动时作废所有日期。 */
export const standupQueries = {
  all: () => ["standups"] as const,
  day: (day?: string) =>
    queryOptions({
      queryKey: [...standupQueries.all(), day],
      queryFn: ({ signal }) => api("GET /api/standups", { query: { day }, signal }),
      refetchInterval: day ? false : 60000,
    }),
};

/** 等待当天列表刷新后再收起表单。 */
export function useSubmitStandup() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: (body: StandupBody) => api("PUT /api/standups", { body }),
    onSuccess: () => client.invalidateQueries({ queryKey: standupQueries.all() }),
  });
}
