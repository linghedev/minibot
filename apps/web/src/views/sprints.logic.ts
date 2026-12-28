/** 迭代按团队自然日分组，进度只统计事项数。 */
import type { Sprint } from "@minibot/protocol/api";
/** 首尾两天都属于当前迭代。 */
export function period(plan: Pick<Sprint, "start" | "end">, today: string) {
  return plan.end < today ? "历史" : plan.start > today ? "即将开始" : "当前";
}
/** 未全部完成时避免四舍五入到百分之百。 */
export function progress(items: Sprint["items"]) {
  const done = items.filter((i) => i.status === "done").length;
  const hours = Number(items.reduce((sum, i) => sum + i.hours, 0).toFixed(2));
  return { done, hours, percent: items.length ? Math.floor((done * 100) / items.length) : 0 };
}
