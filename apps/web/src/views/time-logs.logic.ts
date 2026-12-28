/** 工时用本地日历日期筛选，合计时保留整数分钟。 */
import type { TimeLog } from "@minibot/protocol/api";
/** 日期区间含首尾，空字符串表示不限。 */
export const allLogs = { memberId: "", item: "", from: "", to: "" };
/** 取本地日期，避免午夜附近换算到前一天。 */
export function calendarDate(day: Date) {
  return [
    day.getFullYear(),
    String(day.getMonth() + 1).padStart(2, "0"),
    String(day.getDate()).padStart(2, "0"),
  ].join("-");
}
/** 周一到周日，允许跨年。 */
export function weekRange(today: Date) {
  const day = new Date(today);
  day.setDate(day.getDate() - ((day.getDay() + 6) % 7));
  const from = calendarDate(day);
  day.setDate(day.getDate() + 6);
  return { from, to: calendarDate(day) };
}
/** 汇总和明细共用筛选结果，按投入从多到少列出事项。 */
export function summarize(logs: TimeLog[], filter: typeof allLogs) {
  const { memberId, item, from, to } = filter;
  const rows = logs.filter(
    (row) =>
      (!memberId || row.memberId === memberId) &&
      (!item || row.item === item) &&
      (!from || row.date >= from) &&
      (!to || row.date <= to),
  );
  const totals = new Map<string, number>();
  let minutes = 0;
  for (const row of rows) {
    minutes += row.minutes;
    totals.set(row.item, (totals.get(row.item) ?? 0) + row.minutes);
  }
  return { rows, minutes, items: [...totals].toSorted((a, b) => b[1] - a[1]) };
}
/** 累计时长不按天折算。 */
export function duration(minutes: number) {
  const hours = Math.floor(minutes / 60);
  const rest = minutes % 60;
  if (!hours) return `${minutes} 分钟`;
  return rest ? `${hours} 小时 ${rest} 分钟` : `${hours} 小时`;
}
