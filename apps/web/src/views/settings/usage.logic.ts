/**
 * 团队用量和 Bot 详情共用的数字与提示。估算只覆盖有完整单价的记录，极小的正金额也不能显示为零。
 */
import type { UsageTotals } from "@minibot/protocol/api";

const integer = new Intl.NumberFormat("zh-CN");
const dollars = new Intl.NumberFormat("zh-CN", {
  minimumFractionDigits: 2,
  maximumFractionDigits: 4,
});

/** 保留准确的 token 数和执行次数，方便对照各类用量。 */
export function usageNumber(value: number): string {
  return integer.format(value);
}

/** 输入不含缓存，四项直接相加。月度提醒也用这个合计。 */
export function tokenCount(row: UsageTotals): number {
  return row.input + row.output + row.cacheRead + row.cacheWrite;
}

/** 自动接话判断不是 Bot 执行，分开显示两种次数。 */
export function usageCounts(row: UsageTotals): string {
  return [
    row.runs && `执行 ${usageNumber(row.runs)} 次`,
    row.selections && `接话判断 ${usageNumber(row.selections)} 次`,
  ]
    .filter(Boolean)
    .join(" · ");
}

/** 有缺口时标出记录数。金额是美元，缺价记录不参与求和。 */
export function usageCost({ estimatedUsd, uncovered }: UsageTotals): string {
  if (estimatedUsd === undefined)
    return uncovered ? `费用估算未覆盖 ${usageNumber(uncovered)} 次` : "";
  const amount = estimatedUsd < 0.0001 ? "估算不足 0.0001" : `估算 ${dollars.format(estimatedUsd)}`;
  return `${amount} 美元` + (uncovered ? ` · ${usageNumber(uncovered)} 次未覆盖` : "");
}

/** 只在已设置提醒且当月达到提醒值时显示，其他周期没有阈值。 */
export function reminderText(row: UsageTotals, monthlyTokens: number | undefined) {
  if (monthlyTokens === undefined || tokenCount(row) < monthlyTokens) return;
  return `本月已达到 ${usageNumber(monthlyTokens)} token，任务照常执行。`;
}
