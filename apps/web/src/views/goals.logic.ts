/** 目标按本地日历判断截止日，每项结果等权。 */
import type { Goal } from "@minibot/protocol/api";
/** 超额部分不抵扣其他结果，未完成时显示的百分比不进位到 100。 */
export function goalStatus(goal: Pick<Goal, "results" | "deadline">, now: Date) {
  const { results, deadline } = goal;
  const complete = results.every((r) => r.current >= r.target);
  const progress = complete
    ? 100
    : Math.min(
        99,
        Math.round(
          (100 * results.reduce((sum, r) => sum + Math.min(1, r.current / r.target), 0)) /
            results.length,
        ),
      );
  const today = [
    now.getFullYear(),
    String(now.getMonth() + 1).padStart(2, "0"),
    String(now.getDate()).padStart(2, "0"),
  ].join("-");
  return { progress, overdue: !complete && deadline < today };
}
