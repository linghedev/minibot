/**
 * 将数据库按执行者、模型和触发来源分好的用量合并成各个维度。同一份用量只进合计一次。
 * 自动接话判断没有执行者，和任务共享模型分组，另列判断小计。
 */
import type { UsageGroup, UsageQuery, UsageReport, UsageTotals } from "@minibot/protocol/api";
import type { TokenRates } from "#core/llm/pricing.ts";
import type { RunUsage, SelectionUsage } from "./usage.repository.ts";

const categories = ["input", "output", "cacheRead", "cacheWrite"] as const;

function empty(): UsageTotals {
  return { runs: 0, selections: 0, input: 0, output: 0, cacheRead: 0, cacheWrite: 0, uncovered: 0 };
}

// 目录可能把缺价写成 0。用到的任何一项没有正单价就略过整条记录，不把局部估算当完整费用。
function estimate(row: RunUsage | SelectionUsage, rates: TokenRates | undefined) {
  if (!rates) return;
  let cost = 0;
  for (const key of categories) {
    if (row[key] === 0) continue;
    if (!Number.isFinite(rates[key]) || rates[key] <= 0) return;
    cost += row[key] * rates[key];
  }
  return cost > 0 && Number.isFinite(cost) ? cost / 1_000_000 : undefined;
}

type Groups = Map<string | null, UsageGroup>;

function group(groups: Groups, id: string | null, name: string): UsageGroup {
  let item = groups.get(id);
  if (!item) {
    item = { ...empty(), ...(id !== null && { id }), name };
    groups.set(id, item);
  }
  return item;
}

const tokens = (g: UsageGroup) => g.input + g.output + g.cacheRead + g.cacheWrite;

function sorted(groups: Groups) {
  return [...groups.values()].toSorted(
    (a, b) => tokens(b) - tokens(a) || (a.id ?? "").localeCompare(b.id ?? "", "en"),
  );
}

/** 每项未覆盖的记录仍记入次数和四类 token；模型缺失时单独列出，不能按 Bot 现在的模型推断。 */
export function presentUsage(
  query: UsageQuery,
  timezone: string,
  rows: readonly RunUsage[],
  decisions: readonly SelectionUsage[],
  reminders: UsageReport["reminders"],
  rates: (modelRef: string) => TokenRates | undefined,
): UsageReport {
  const total = empty();
  const selection = empty();
  const bots: Groups = new Map();
  const models: Groups = new Map();
  const routines: Groups = new Map();
  for (const row of [...rows, ...decisions]) {
    const ref = row.modelRef?.trim() || null;
    const usd = estimate(row, ref ? rates(ref) : undefined);
    const targets = [total, group(models, ref, ref ?? "未记录模型")];
    const run = "botId" in row;
    if (run) {
      targets.push(group(bots, row.botId, row.botName));
      if (row.routineId)
        targets.push(group(routines, row.routineId, row.routineName ?? row.routineId));
    } else targets.push(selection);
    for (const target of targets) {
      if (run) target.runs += row.count;
      else target.selections += row.count;
      for (const key of categories) target[key] += row[key];
      if (usd === undefined) target.uncovered += row.count;
      else target.estimatedUsd = (target.estimatedUsd ?? 0) + usd;
    }
  }
  return {
    period: query.period,
    timezone,
    total,
    selection,
    bots: sorted(bots),
    models: sorted(models),
    routines: sorted(routines),
    reminders,
  };
}
