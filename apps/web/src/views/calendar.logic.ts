/** 日历按本地自然日分组。用日历加减跨越夏令时，每周从周一开始。 */
import type { CalendarRecord, Routine } from "@minibot/protocol/api";
import { Cron } from "croner";
import { scheduleText } from "#lib/routines/routines.ts";

const pad = (n: number) => String(n).padStart(2, "0");
/** 可直接用于日期输入框，也可按字典序比较。 */
export function dateKey(d: Date) {
  return [String(d.getFullYear()).padStart(4, "0"), pad(d.getMonth() + 1), pad(d.getDate())].join(
    "-",
  );
}
/** 移动整月时先回到月初，避免月末溢出。 */
export function shift(day: string, days: number, months = 0) {
  const d = new Date(day + "T12:00");
  if (months) d.setMonth(d.getMonth() + months, 1);
  d.setDate(d.getDate() + days);
  return dateKey(d);
}
/** 月视图补齐首尾两周，周视图固定七天。 */
export function calendarDays(day: string, month: boolean) {
  const first = month ? day.slice(0, 8) + "01" : day;
  const start = shift(first, -((new Date(first + "T12:00").getDay() + 6) % 7));
  const end = month ? shift(first, 0, 1) : shift(start, 7);
  const days: string[] = [];
  do {
    days.push(shift(start, days.length));
  } while (days.length % 7 !== 0 || shift(start, days.length) < end);
  return days;
}
/** 同一任务一天内的多次计划合并展示，保留次数和首次时间。 */
export type Entry =
  | CalendarRecord
  | {
      kind: "routine";
      id: string;
      owner: string;
      day: string;
      title: string;
      note: string;
      times: string[];
      more: boolean;
      done: false;
    };
/** 只展开从下次执行开始的计划，停用和纯 webhook 没有计划时刻。 */
export function planned(r: Routine, days: string[]): Extract<Entry, { kind: "routine" }>[] {
  if (!r.enabled || !r.schedule || r.nextAt === undefined) return [];
  const start = new Date(days[0] + "T00:00").getTime();
  const end = new Date(shift(days.at(-1)!, 1) + "T00:00").getTime();
  const cron =
    r.schedule.kind === "cron"
      ? new Cron(r.schedule.cron, { timezone: r.schedule.timezone, mode: "5-part", paused: true })
      : undefined;
  let at: number | undefined =
    r.nextAt < start ? cron?.nextRun(new Date(start - 1))?.getTime() : r.nextAt;
  const rows: Extract<Entry, { kind: "routine" }>[] = [];
  while (at !== undefined && at < end) {
    const date = new Date(at);
    const day = dateKey(date);
    const last = rows.at(-1);
    const time = pad(date.getHours()) + ":" + pad(date.getMinutes());
    if (last?.day === day && last.times.length === 24) {
      // 高频计划只列前 24 次，直接从次日零点查找，避免逐分钟遍历整月。
      last.more = true;
      date.setHours(24, 0, 0, -1);
    } else if (last?.day === day) last.times.push(time);
    else
      rows.push({
        kind: "routine",
        id: r.id,
        owner: "bot:" + r.botId,
        day,
        title: r.name,
        note: scheduleText(r) + "\n" + r.instruction,
        times: [time],
        more: false,
        done: false,
      });
    at = cron?.nextRun(date)?.getTime();
  }
  return rows;
}
/** 高频任务只统计列出的时刻，末尾的加号表示实际次数更多。 */
export function workload(items: Entry[]) {
  const total = items.reduce(
    (sum, item) => sum + (item.kind === "routine" ? item.times.length : 1),
    0,
  );
  return {
    total,
    label: String(total) + (items.some((item) => item.kind === "routine" && item.more) ? "+" : ""),
  };
}
/** 全天事项在次日才算逾期。 */
export function overdue(item: Entry, today: string) {
  return item.kind !== "routine" && !item.done && item.day < today;
}
/** 示例只在网页生成，不写入团队数据库。 */
export function examples(today: string, member: string, bot: string): CalendarRecord[] {
  function sample(
    id: string,
    offset: number,
    kind: "todo" | "content",
    title: string,
    note: string,
    owner = member,
    done = false,
  ) {
    return { id: "sample-" + id, day: shift(today, offset), title, kind, note, owner, done };
  }
  return [
    sample("review", -1, "todo", "核对版本说明", "确认升级步骤和兼容性说明。"),
    sample("triage", 0, "todo", "整理社区反馈", "把重复的 Issue 归到一起。", bot),
    sample("post", 0, "content", "发布本周开发进展", "配图和更新摘要同步到社区。"),
    sample("merge", 0, "todo", "评审贡献者 PR", "检查文档示例能否直接运行。"),
    sample("guide", 2, "content", "更新上手教程", "录制首次配置的操作步骤。", bot),
    sample("done", -2, "todo", "确定发布范围", "和维护者核对里程碑。", member, true),
  ];
}
