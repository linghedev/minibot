/**
 * 例行任务记录的时间和监控条件按原计划解释。不会用浏览器所在时区代替执行时区，
 * 简报链接中的记录编号优先于任务列表筛选。
 */
import type { RoutineHistoryQuery, RoutineOccurrence, WatchRule } from "@minibot/protocol/api";
import { RUN_STATUS_TEXT } from "#lib/chats/run-result.ts";

/** 插话的接收回执和原任务的最终结果要分别说明，收到插话后仍可能在应用前结束。 */
export function steerSummary(steer: NonNullable<RoutineOccurrence["steers"]>[number]) {
  let delivery = "未应用插话";
  if (steer.delivery === "applied") delivery = "已应用插话";
  else if (steer.status === "running")
    delivery = steer.delivery === "accepted" ? "已接收插话" : "等待接收插话";
  return `${steer.name} · ${delivery} · 原任务${RUN_STATUS_TEXT[steer.status]}`;
}

/** 没有筛选时显示任务列表，空对象表示全部记录。 */
export function historyFilter(
  params: URLSearchParams,
): Pick<RoutineHistoryQuery, "routineId" | "occurrence"> | undefined {
  const occurrence = params.get("occurrence");
  const routineId = params.get("routineId");
  if (occurrence) return { occurrence };
  if (routineId) return { routineId };
  if (params.get("history") === "all") return {};
}

/** 给计划和实际时间使用同一个带秒的格式，旧浏览器无法识别的时区改用明确标注的 UTC。 */
export function historyTime(timezone: string) {
  try {
    const format = new Intl.DateTimeFormat("zh-CN", {
      timeZone: timezone,
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
      second: "2-digit",
      hourCycle: "h23",
    }).format;
    return { zone: timezone, format };
  } catch {
    // 浏览器可能没有服务端支持的新时区名。
    return {
      zone: "UTC",
      format: (at: number) => new Date(at).toISOString().slice(0, 19).replace("T", " "),
    };
  }
}

const sourceNames = {
  feishu_calendar: "飞书日历",
  feishu_table: "飞书多维表格",
  feishu_doc: "飞书文档",
  github_pr: "GitHub PR",
  github_checks: "GitHub 检查",
  github_issue: "GitHub 问题",
};

/** 给成员核对实际监控的来源和提醒条件，保留原始字段名和比较值。 */
export function watchSummary({ source, condition }: WatchRule) {
  const name = sourceNames[source.kind];
  const target =
    "repo" in source ? `${name} ${source.owner}/${source.repo} #${source.number}` : name;
  const field = "field" in condition && condition.field ? condition.field : "内容";
  const label = field === "count" ? "条目数" : field === "conclusion" ? "检查结果" : field;
  switch (condition.kind) {
    case "added":
      return `${target} · 有新增条目`;
    case "changed":
      return `${target} · ${label}变化`;
    case "contains":
      return `${target} · ${label}包含「${condition.text}」`;
    case "equals":
      return `${target} · ${label}为「${condition.value}」`;
    case "gte":
      return `${target} · ${label}达到或超过 ${condition.value}`;
    case "lte":
      return `${target} · ${label}不超过 ${condition.value}`;
    case "drop":
      return `${target} · ${label}比初始值下降至少 ${condition.percent}%`;
  }
}
