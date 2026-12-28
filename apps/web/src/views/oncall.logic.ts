/** 班次按开始日升序传入。先从全表确定交接人，再筛选个人班次，以免漏掉其他成员的交接。 */
import type { OncallRoster } from "@minibot/protocol/api";

/** 空档期仍显示最近结束的一班。历史班次从近到远。 */
export function rosterSections({ today, shifts }: OncallRoster, memberId?: string) {
  const previous = shifts.findLast((s) => s.end < today);
  const current = shifts.find((s) => s.start <= today && s.end >= today);
  const next = shifts.find((s) => s.start > today);
  const visible = shifts.filter((s) => !memberId || s.memberId === memberId);
  return {
    previous,
    current,
    next,
    upcoming: visible.filter((s) => s.end >= today),
    past: visible.filter((s) => s.end < today).toReversed(),
  };
}

/** 顺着已排序的连续班次跳到第一个空档。用 UTC 做日期加法，避开夏令时。 */
export function firstOpenDay({ today, shifts }: OncallRoster) {
  let day = today;
  for (const shift of shifts) {
    if (shift.start > day) break;
    if (shift.end >= day)
      day = new Date(Date.parse(shift.end) + 86400000).toISOString().slice(0, 10);
  }
  return day;
}
