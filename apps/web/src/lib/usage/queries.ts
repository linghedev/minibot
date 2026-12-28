/**
 * 用量只在成员展开时读取。团队与单个 Bot 各自缓存，打开期间定期重取，覆盖跨日和没有 Bot 接话的情况。
 */
import type { UsageQuery, UsageReminder, UsageReport } from "@minibot/protocol/api";
import { type QueryClient, queryOptions, useMutation, useQueryClient } from "@tanstack/react-query";
import { api } from "#lib/api.ts";
import { briefingQueries } from "#lib/briefing/queries.ts";

/** 更改月度提醒后，团队和对应 Bot 的统计都要刷新。 */
export const usageQueries = {
  all: () => ["usage"] as const,
  report: (query: UsageQuery) =>
    queryOptions({
      queryKey: [...usageQueries.all(), query] as const,
      queryFn: ({ signal }) => api("GET /api/usage", { query, signal }),
      staleTime: 0,
      refetchInterval: 60_000,
    }),
};

/** 先写入服务端。成功后即使重取用量失败，当前页面仍显示已经保存的提醒。 */
export async function saveUsageReminder(client: QueryClient, body: UsageReminder) {
  await api("PUT /api/usage/reminder", { body });
  for (const botId of [undefined, body.botId]) {
    const { queryKey } = usageQueries.report({ period: "month", botId });
    client.setQueryData(queryKey, (report: UsageReport | undefined) => {
      if (!report) return;
      const reminders = report.reminders.filter((item) => item.botId !== body.botId);
      if (body.monthlyTokens !== null)
        reminders.push({ botId: body.botId, monthlyTokens: body.monthlyTokens });
      return { ...report, reminders };
    });
  }
  await Promise.all([
    client.invalidateQueries({ queryKey: usageQueries.all() }),
    client.invalidateQueries({ queryKey: briefingQueries.all() }),
  ]);
}

/** 每个 Bot 只保存一项提醒。成功后刷新当前已展开的用量。 */
export function useUsageReminder() {
  const client = useQueryClient();
  return useMutation({ mutationFn: (body: UsageReminder) => saveUsageReminder(client, body) });
}
