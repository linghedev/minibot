/**
 * 设计稿里的用量示例。展示协作的多次执行、未计价的自建模型和单独的接话判断，切换周期和改提醒都不请求后端。
 */
import { useState } from "react";
import type { UsageReport, UsageTotals } from "@minibot/protocol/api";
import { useUsagePeriod } from "#lib/usage/use-usage-period.ts";
import { UsageView } from "#views/settings/usage.tsx";
import { useDesign } from "./store.ts";

function sum(rows: UsageTotals[]): UsageTotals {
  const total: UsageTotals = {
    runs: 0,
    selections: 0,
    input: 0,
    output: 0,
    cacheRead: 0,
    cacheWrite: 0,
    uncovered: 0,
  };
  for (const row of rows) {
    for (const key of [
      "runs",
      "selections",
      "input",
      "output",
      "cacheRead",
      "cacheWrite",
      "uncovered",
    ] as const)
      total[key] += row[key];
    if (row.estimatedUsd !== undefined)
      total.estimatedUsd = (total.estimatedUsd ?? 0) + row.estimatedUsd;
  }
  return total;
}

/** 设计稿在本页保存提醒，重新加载时恢复初始状态。 */
export function DesignUsage({ botId }: { botId?: string }) {
  const data = useDesign();
  const [period, setPeriod] = useUsagePeriod(botId);
  const [reminders, setReminders] = useState<UsageReport["reminders"]>([]);
  const n = period === "month" ? 15 : period === "week" ? 4 : 1;
  const active = data.bots.filter((b) => (!botId || b.id === botId) && b.id !== "bot-web-10");
  const bots = active.map(({ id, name }) => {
    const units = (id === "bot-host-35" ? 7 : 2) * n;
    const unknown = id === "bot-fs-26";
    return {
      id,
      name,
      runs: units,
      selections: 0,
      input: 1280 * units,
      output: 410 * units,
      cacheRead: 2850 * units,
      cacheWrite: 320 * units,
      uncovered: unknown ? units : 0,
      ...(!unknown && { estimatedUsd: 0.0038 * units }),
    };
  });
  const selection = botId
    ? sum([])
    : {
        runs: 0,
        selections: 3 * n,
        input: 610 * n,
        output: 12 * n,
        cacheRead: 80 * n,
        cacheWrite: 0,
        estimatedUsd: 0.0004 * n,
        uncovered: 0,
      };
  const model = "deepseek/deepseek-v4-pro";
  const models = [
    { id: model, name: model, ...sum([...bots.filter((b) => !b.uncovered), selection]) },
    { id: "local/team", name: "local/team", ...sum(bots.filter((b) => b.uncovered)) },
  ].filter((row) => row.runs || row.selections);
  const routines = bots.flatMap((b) => {
    const routine = data.routines.find((r) => r.botId === b.id);
    return routine ? [{ ...b, id: routine.id, name: routine.name }] : [];
  });
  return (
    <UsageView
      botId={botId}
      period={period}
      onPeriod={setPeriod}
      report={
        period && {
          period,
          timezone: data.timezone,
          total: sum([selection, ...bots]),
          selection,
          bots,
          models,
          routines,
          reminders: period === "month" ? reminders : [],
        }
      }
      onRefresh={() => setReminders([...reminders])}
      onReminder={({ botId: id, monthlyTokens }) =>
        setReminders(monthlyTokens === null ? [] : [{ botId: id, monthlyTokens }])
      }
    />
  );
}
