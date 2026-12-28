/**
 * 设置和 Bot 详情共用的用量查询。收起时不取数据，查询失败不影响模型设置或对话。
 */
import { useQuery } from "@tanstack/react-query";
import { errorText } from "#lib/errors.ts";
import { usageQueries, useUsageReminder } from "#lib/usage/queries.ts";
import { useUsagePeriod } from "#lib/usage/use-usage-period.ts";
import { UsageView } from "#views/settings/usage.tsx";

/** 不指定 Bot 时包含团队的自动接话判断。只在 Bot 详情中提供修改提醒的入口。 */
export function UsagePanel({ botId }: { botId?: string }) {
  const [period, setPeriod] = useUsagePeriod(botId);
  const usage = useQuery({
    ...usageQueries.report({ botId, period: period ?? "month" }),
    enabled: period !== undefined,
  });
  const reminder = useUsageReminder();
  return (
    <UsageView
      botId={botId}
      period={period}
      onPeriod={setPeriod}
      report={usage.data}
      error={usage.isError ? errorText(usage.error) : undefined}
      refreshing={usage.isFetching}
      onRefresh={() => void usage.refetch()}
      onReminder={(body) => reminder.mutateAsync(body)}
    />
  );
}
