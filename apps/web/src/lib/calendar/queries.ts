/** 团队日历每半分钟同步其他成员的改动，保存后立即刷新。 */
import type { CalendarBody } from "@minibot/protocol/api";
import { queryOptions, useMutation, useQueryClient } from "@tanstack/react-query";
import { api } from "#lib/api.ts";

/** 所有日期共用同一份记录，翻页无需重取。 */
export const calendarQuery = queryOptions({
  queryKey: ["calendar"],
  queryFn: () => api("GET /api/calendar"),
  refetchInterval: 30000,
});

/** 写入失败时由发起操作的界面保留输入并显示原因。 */
export function useSaveCalendar() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: (input: CalendarBody | { id: string; done: boolean }) =>
      "id" in input
        ? api("PATCH /api/calendar/:id", { params: { id: input.id }, body: { done: input.done } })
        : api("POST /api/calendar", { body: input }),
    onSuccess: () => client.invalidateQueries({ queryKey: calendarQuery.queryKey }),
  });
}
