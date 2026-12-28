/**
 * 例行任务（PRD 4.6）的时间：cron 的检查、下次触发的时刻和中文说法，一次性触发的时间怎么解析，一个时刻在某个时区里怎么写。
 * 都是纯函数，不碰数据库；cron 用 `croner` 算。检查不过时抛 `AppError("invalid", …)`，原因是给模型看的，写明怎么改。
 * 时区换算只用 `Intl`：一个钟面时间按时区换成时刻时，夏令时跳过的那一小时里的时间按跳之前的偏移算。
 */
import { Cron } from "croner";
import { AppError } from "#core/errors.ts";
import type { NextPlan, RoutineRow } from "./routines.repository.ts";

const WEEKDAYS = ["日", "一", "二", "三", "四", "五", "六"];

function wallClock(ms: number, timezone: string) {
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone: timezone,
    hourCycle: "h23",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
    weekday: "short",
  }).formatToParts(new Date(ms));
  const get = (type: string) => parts.find((part) => part.type === type)?.value ?? "";
  const days = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
  return {
    year: Number(get("year")),
    month: Number(get("month")),
    day: Number(get("day")),
    hour: Number(get("hour")),
    minute: Number(get("minute")),
    second: Number(get("second")),
    weekday: days.indexOf(get("weekday")),
  };
}

// 这个时刻在 `timezone` 里比 UTC 快多少毫秒。
function offsetAt(ms: number, timezone: string): number {
  const w = wallClock(ms, timezone);
  const asUtc = Date.UTC(w.year, w.month - 1, w.day, w.hour, w.minute, w.second);
  return asUtc - Math.floor(ms / 1000) * 1000;
}

// `timezone` 里的一个钟面时间是哪个时刻。夏令时跳过的那一小时里的时间，按跳之前的偏移算。
function fromWallClock(utcGuess: number, timezone: string): number {
  let at = utcGuess - offsetAt(utcGuess, timezone);
  const again = offsetAt(at, timezone);
  if (utcGuess - again !== at) at = utcGuess - again;
  return at;
}

const pad = (n: number) => String(n).padStart(2, "0");

/**
 * 一个时刻在某个时区里怎么写，给模型和成员看：`2026-12-16 09:00（周三）`。
 * @param timezone IANA 时区名
 */
export function formatTime(ms: number, timezone: string): string {
  const w = wallClock(ms, timezone);
  return `${w.year}-${pad(w.month)}-${pad(w.day)} ${pad(w.hour)}:${pad(w.minute)}（周${WEEKDAYS[w.weekday]}）`;
}

const AT_PATTERN =
  /^(\d{4})-(\d{2})-(\d{2})[T ](\d{2}):(\d{2})(?::(\d{2})(?:\.\d+)?)?\s*(Z|[+-]\d{2}:?\d{2})?$/i;

/**
 * 解析一次性触发的时间。认两种写法：不带偏移的（`2027-01-05T09:00:00`、`2027-01-05 09:00`），按 `timezone` 解释；
 * 带偏移的（`…+08:00`、`…Z`），偏移为准，`timezone` 只用来显示。
 * @returns 那个时刻的毫秒时间戳
 * @throws 写法不对、日期不存在（如 2 月 30 日）、时间不晚于 `now` 时抛 `AppError("invalid", …)`，原因是给模型看的，写明怎么改
 */
export function parseAt(raw: string, timezone: string, now: number): number {
  const match = AT_PATTERN.exec(raw.trim());
  if (!match)
    throw new AppError(
      "invalid",
      `at「${raw}」不是一个时间。写成 2027-01-05T09:00:00 这样（按 timezone 或团队默认时区解释），或者带上偏移，如 2027-01-05T09:00:00+08:00`,
    );
  const [, y, mo, d, h, mi, s, offset] = match;
  const fields = [
    Number(y),
    Number(mo) - 1,
    Number(d),
    Number(h),
    Number(mi),
    Number(s ?? 0),
  ] as const;
  const utc = Date.UTC(...fields);
  const check = new Date(utc);
  if (
    check.getUTCMonth() !== fields[1] ||
    check.getUTCDate() !== fields[2] ||
    fields[3] > 23 ||
    fields[4] > 59 ||
    fields[5] > 59
  )
    throw new AppError("invalid", `at「${raw}」里的日期或时间不存在`);
  let at: number;
  if (!offset) at = fromWallClock(utc, timezone);
  else if (offset.toUpperCase() === "Z") at = utc;
  else {
    const sign = offset.startsWith("-") ? -1 : 1;
    const digits = offset.slice(1).replace(":", "");
    at = utc - sign * (Number(digits.slice(0, 2)) * 60 + Number(digits.slice(2))) * 60_000;
  }
  if (at <= now)
    throw new AppError(
      "invalid",
      `at「${raw}」已经过去了：现在是 ${formatTime(now, timezone)}（${timezone}）。要写一个以后的时间；不确定现在的日期时先用 bash 执行 date`,
    );
  return at;
}

function cronJob(expr: string, timezone: string): Cron {
  return new Cron(expr, { timezone, mode: "5-part", paused: true });
}

/**
 * 检查一个 cron 表达式：要是 5 段（分、时、日、月、周），croner 能解析，并且以后确实会触发。
 * 日和周都写了时按传统 cron 的规则，满足其一就触发。
 * @returns 去掉多余空白之后的表达式
 * @throws 不合法时抛 `AppError("invalid", …)`，原因是给模型看的，写明怎么改
 */
export function checkCron(raw: string, timezone: string, now: number): string {
  const expr = raw.trim().split(/\s+/).join(" ");
  const count = expr === "" ? 0 : expr.split(" ").length;
  const hint =
    "5 段依次是 分(0-59) 时(0-23) 日(1-31) 月(1-12) 周(0-6，0 是周日)，例如每个工作日 9 点是 `0 9 * * 1-5`";
  if (count !== 5)
    throw new AppError("invalid", `cron「${raw}」有 ${count} 段，要写 5 段。${hint}`);
  let next: Date | null;
  try {
    next = cronJob(expr, timezone).nextRun(new Date(now));
  } catch (error) {
    const reason = error instanceof Error ? error.message : String(error);
    throw new AppError("invalid", `cron「${raw}」不合法（${reason}）。${hint}`);
  }
  if (!next) throw new AppError("invalid", `cron「${raw}」永远不会触发（例如 2 月 30 日），换一个`);
  return expr;
}

/**
 * cron 下一次触发的时刻。
 * @param after 从这个时刻之后找（不含它）
 * @returns 毫秒时间戳；以后不会再触发时返回 `undefined`
 */
export function nextCronRun(expr: string, timezone: string, after: number): number | undefined {
  return cronJob(expr, timezone).nextRun(new Date(after))?.getTime();
}

type Schedule = Pick<RoutineRow, "enabled" | "revision" | "timezone" | "onceAt" | "cron">;

/** 下一次实际到点的时间和计算依据一起保存，默认时区变动后仍能判断旧计划是否有效。 */
export function nextPlan(row: Schedule, timezone: string, after: number): NextPlan {
  const zone = row.timezone ?? timezone;
  let at: number | undefined;
  if (row.enabled) {
    if (row.cron) at = nextCronRun(row.cron, zone, after);
    else if (row.onceAt && row.onceAt.getTime() > after) at = row.onceAt.getTime();
  }
  return at === undefined
    ? { nextAt: null, nextRevision: null, nextTimezone: null }
    : { nextAt: new Date(at), nextRevision: row.revision, nextTimezone: zone };
}

/**
 * 先核对停机前留下的时刻。旧库没有计划版本和时区时，仍按当时保存的下次时间识别。
 * 反向查最后一个到点时刻，不逐分钟遍历停机期间的全部计划。
 */
export function missedPlan(row: Schedule & NextPlan, timezone: string, now: number) {
  const zone = row.timezone ?? timezone;
  const scheduledAt = row.nextAt ?? row.onceAt;
  if (!row.enabled || !scheduledAt || scheduledAt.getTime() > now) return;
  if (row.nextRevision !== null && row.nextRevision !== row.revision) return;
  if (row.nextTimezone !== null && row.nextTimezone !== zone) return;
  if (row.onceAt?.getTime() === scheduledAt.getTime()) return { scheduledAt, timezone: zone };
  if (!row.cron) return;
  const cron = cronJob(row.cron, zone);
  if (cron.nextRun(new Date(scheduledAt.getTime() - 1000))?.getTime() !== scheduledAt.getTime())
    return;
  // previousRuns 不包含传入的时刻，重启恰好落在整分钟时也要算上这一刻。
  const [last] = cron.previousRuns(1, new Date(now + 1));
  return {
    scheduledAt,
    timezone: zone,
    ...(last && last > scheduledAt && { missedThrough: last }),
  };
}

const DOW_ORDER = [1, 2, 3, 4, 5, 6, 0];

// cron 里的一个数字、一串用逗号分开的数字（不重复，排好序）、`*/N` 里的 N；不是这种写法时是 `undefined`。
const cronNumber = (s: string, lo: number, hi: number) =>
  /^\d+$/.test(s) && Number(s) >= lo && Number(s) <= hi ? Number(s) : undefined;
function cronList(s: string, lo: number, hi: number) {
  const values = s.split(",").map((x) => cronNumber(x, lo, hi));
  if (values.some((v) => v === undefined)) return undefined;
  const unique = [...new Set(values as number[])];
  return unique.length === values.length ? unique.toSorted((a, b) => a - b) : undefined;
}
const cronStep = (s: string) => /^\*\/(\d+)$/.exec(s)?.[1];

/**
 * cron 的中文说法，网页的例行任务卡片和给模型的结果里用。认得的几类：每分钟、每 N 分钟（N 整除 60）、每小时的第 M 分、
 * 每 N 小时（N 整除 24）、每天 / 工作日 / 周末 / 每周几的几个固定时刻、每月几日、每年几月几日。
 * 认不出的写成「cron：原式」，不会说错。
 */
export function cronText(expr: string): string {
  const fallback = `cron：${expr}`;
  const fields = expr.trim().split(/\s+/);
  if (fields.length !== 5) return fallback;
  const [mi, h, dom, mon, dow] = fields as [string, string, string, string, string];
  const anyDay = dom === "*" && mon === "*" && dow === "*";

  if (h === "*" && anyDay) {
    if (mi === "*") return "每分钟";
    const n = Number(cronStep(mi));
    if (n >= 1 && n <= 30 && 60 % n === 0) return n === 1 ? "每分钟" : `每 ${n} 分钟`;
    const m = cronNumber(mi, 0, 59);
    return m === undefined ? fallback : `每小时的第 ${m} 分`;
  }
  const m = cronNumber(mi, 0, 59);
  if (m === undefined) return fallback;
  const hourStep = Number(cronStep(h));
  if (anyDay && hourStep >= 1 && hourStep <= 12 && 24 % hourStep === 0)
    return hourStep === 1 ? `每小时的第 ${m} 分` : `每 ${hourStep} 小时（第 ${m} 分）`;
  const hours = cronList(h, 0, 23);
  if (!hours) return fallback;
  const times = hours.map((hour) => `${pad(hour)}:${pad(m)}`).join("、");

  if (dom === "*" && mon === "*") {
    if (dow === "*") return `每天 ${times}`;
    const days = new Set<number>();
    for (const piece of dow.split(",")) {
      const range = /^(\d)-(\d)$/.exec(piece);
      const [from, to] = range
        ? [Number(range[1]), Number(range[2])]
        : [cronNumber(piece, 0, 7), cronNumber(piece, 0, 7)];
      if (from === undefined || to === undefined || from > to || to > 7) return fallback;
      for (let d = from; d <= to; d++) days.add(d % 7);
    }
    const key = [...days].toSorted().join("");
    if (key === "0123456") return `每天 ${times}`;
    if (key === "12345") return `工作日 ${times}`;
    if (key === "06") return `周末 ${times}`;
    const names = DOW_ORDER.filter((d) => days.has(d)).map((d) => `周${WEEKDAYS[d]}`);
    return `每${names.join("、")} ${times}`;
  }
  if (dow !== "*") return fallback;
  const days = cronList(dom, 1, 31);
  if (!days) return fallback;
  if (mon === "*") return `每月 ${days.join("、")} 日 ${times}`;
  const month = cronNumber(mon, 1, 12);
  if (month === undefined || days.length !== 1) return fallback;
  return `每年 ${month} 月 ${days[0]} 日 ${times}`;
}
