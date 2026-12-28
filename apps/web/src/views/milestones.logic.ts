/** 目标日可以直接按年月日字符串比较，已完成的里程碑不参与到期提醒。 */
import type { Milestone } from "@minibot/protocol/api";

/** 瑞典语的日期格式为四位年、两位月、两位日，用连字符分隔。 */
export function teamDay(now: number, timezone: string) {
  return new Intl.DateTimeFormat("sv-SE", { timeZone: timezone }).format(now);
}

/** 输入已按目标日期升序排列，同一天到期的未完成节点并列。 */
export function milestoneRows(items: Milestone[], today: string, status: string, owner: string) {
  const visible = items.filter(
    (m) =>
      (status === "all" || m.status === status) &&
      (owner === "all" || (m.ownerId ?? "none") === owner),
  );
  const next = visible.find((m) => m.status !== "completed" && m.targetDate >= today)?.targetDate;
  return visible.map((item) => ({
    item,
    overdue: item.status !== "completed" && item.targetDate < today,
    next: item.status !== "completed" && item.targetDate === next,
  }));
}
