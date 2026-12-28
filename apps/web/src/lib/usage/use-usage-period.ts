/** 详情和设计稿共用的用量展开状态。从简报进入时定位本月，点到同一页也要重新打开。 */
import type { UsageQuery } from "@minibot/protocol/api";
import { useEffect, useState } from "react";
import { useLocation } from "react-router";

type Period = UsageQuery["period"] | undefined;

/** 详情页从简报打开时，等到对应的卡片挂载后再滚动。手动收起和切换周期不修改浏览历史。 */
export function useUsagePeriod(botId?: string) {
  const { hash, key } = useLocation();
  const entry = botId && hash === "#usage" ? key : undefined;
  const [state, change] = useState<{ entry: string | undefined; period: Period }>();
  const period = state && state.entry === entry ? state.period : entry ? "month" : undefined;
  useEffect(() => {
    if (entry) document.getElementById("usage")?.scrollIntoView({ block: "start" });
  }, [entry]);
  return [period, (next: Period) => change({ entry, period: next })] as const;
}
