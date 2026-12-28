import assert from "node:assert/strict";
import { describe, test } from "node:test";
import {
  checkCron,
  cronText,
  formatTime,
  missedPlan,
  nextCronRun,
  nextPlan,
  parseAt,
} from "./schedule.ts";

const SH = "Asia/Shanghai";
const NY = "America/New_York";
const utc = (iso: string) => new Date(iso).getTime();

describe("时间和文字", () => {
  test("cron 的中文说法：常见写法和兜底", () => {
    const cases: [string, string][] = [
      ["* * * * *", "每分钟"],
      ["*/30 * * * *", "每 30 分钟"],
      ["*/5 * * * *", "每 5 分钟"],
      ["*/7 * * * *", "cron：*/7 * * * *"],
      ["15 * * * *", "每小时的第 15 分"],
      ["0 */2 * * *", "每 2 小时（第 0 分）"],
      ["30 2 * * *", "每天 02:30"],
      ["0 9 * * 1-5", "工作日 09:00"],
      ["0 9,18 * * 1-5", "工作日 09:00、18:00"],
      ["0 10 * * 0,6", "周末 10:00"],
      ["0 10 * * 6-7", "周末 10:00"],
      ["0 8 * * 1,3,5", "每周一、周三、周五 08:00"],
      ["0 8 * * 0", "每周日 08:00"],
      ["0 8 * * 0-6", "每天 08:00"],
      ["0 3 1 * *", "每月 1 日 03:00"],
      ["0 3 1,15 * *", "每月 1、15 日 03:00"],
      ["0 0 1 1 *", "每年 1 月 1 日 00:00"],
      ["0 9-18 * * 1-5", "cron：0 9-18 * * 1-5"],
      ["0 9 1 * 1", "cron：0 9 1 * 1"],
      ["0 9 * * MON-FRI", "cron：0 9 * * MON-FRI"],
    ];
    for (const [expr, text] of cases) assert.equal(cronText(expr), text, expr);
  });

  test("cron 的检查：段数、写法、永远不会触发", () => {
    const now = utc("2026-12-15T01:30:00Z");
    assert.equal(checkCron("  0  9 * *   1-5 ", SH, now), "0 9 * * 1-5");
    assert.throws(() => checkCron("0 0 9 * * 1-5", SH, now), /有 6 段，要写 5 段/);
    assert.throws(() => checkCron("@daily", SH, now), /有 1 段/);
    assert.throws(() => checkCron("61 * * * *", SH, now), /不合法/);
    assert.throws(() => checkCron("0 0 30 2 *", SH, now), /永远不会触发/);
  });

  test("cron 的下次触发时间按时区算", () => {
    // 2026-12-15 是周二。上海 09:30，纽约前一天 20:30。
    const now = utc("2026-12-15T01:30:00Z");
    assert.equal(nextCronRun("0 9 * * 1-5", SH, now), utc("2026-12-16T01:00:00Z"));
    assert.equal(nextCronRun("0 9 * * 1-5", NY, now), utc("2026-12-15T14:00:00Z"));
    assert.equal(nextCronRun("0 9 * * 1-5", "UTC", now), utc("2026-12-15T09:00:00Z"));
    assert.equal(nextCronRun("*/30 * * * *", SH, now), utc("2026-12-15T02:00:00Z"));
    // 周五之后跳过周末。
    assert.equal(
      nextCronRun("0 9 * * 1-5", SH, utc("2026-12-18T02:00:00Z")),
      utc("2026-12-21T01:00:00Z"),
    );
    // 夏令时：纽约 2027 年 3 月 14 日起是 -04:00。
    assert.equal(
      nextCronRun("0 9 * * *", NY, utc("2027-03-15T00:00:00Z")),
      utc("2027-03-15T13:00:00Z"),
    );
  });

  test("停机跨越夏令时，错过的首尾两个当地九点相差 23 小时，下一次仍在当地九点", () => {
    const schedule = { enabled: true, revision: 3, onceAt: null, timezone: NY, cron: "0 9 * * *" };
    const first = new Date("2027-03-13T14:00:00Z");
    const last = new Date("2027-03-14T13:00:00Z");
    const plan = nextPlan(schedule, SH, first.getTime() - 1);
    assert.deepEqual(plan, { nextAt: first, nextRevision: 3, nextTimezone: NY });
    const row = { ...schedule, ...plan };
    assert.equal(missedPlan(row, SH, first.getTime() - 1), undefined);
    assert.deepEqual(missedPlan(row, SH, last.getTime() - 1), { scheduledAt: first, timezone: NY });
    assert.deepEqual(missedPlan(row, SH, last.getTime()), {
      scheduledAt: first,
      missedThrough: last,
      timezone: NY,
    });
    assert.equal(
      nextPlan(schedule, SH, last.getTime()).nextAt?.toISOString(),
      "2027-03-15T13:00:00.000Z",
    );
    assert.equal(missedPlan({ ...row, cron: "0 10 * * *" }, SH, last.getTime()), undefined);
  });

  test("旧库长时间停机只记一段范围，不能把不符合原表达式的旧时间当作漏跑", () => {
    const scheduledAt = new Date("2025-01-01T00:00:00Z");
    const missedThrough = new Date("2028-02-29T23:59:00Z");
    const row = {
      enabled: true,
      revision: 1,
      timezone: null,
      cron: "* * * * *",
      onceAt: null,
      nextAt: scheduledAt,
      nextRevision: null,
      nextTimezone: null,
    };
    assert.deepEqual(missedPlan(row, "UTC", missedThrough.getTime() + 58_500), {
      scheduledAt,
      missedThrough,
      timezone: "UTC",
    });
    assert.equal(missedPlan({ ...row, nextAt: null }, "UTC", missedThrough.getTime()), undefined);
    assert.equal(
      missedPlan(
        { ...row, nextAt: new Date(scheduledAt.getTime() + 1) },
        "UTC",
        missedThrough.getTime(),
      ),
      undefined,
    );
  });

  test("一次性的时间：不带偏移按时区解释，带偏移的以偏移为准；过去的、写错的报错", () => {
    const now = utc("2026-12-15T01:30:00Z");
    assert.equal(parseAt("2027-01-05T09:00:00", SH, now), utc("2027-01-05T01:00:00Z"));
    assert.equal(parseAt("2027-01-05 09:00", NY, now), utc("2027-01-05T14:00:00Z"));
    assert.equal(parseAt("2027-07-05T09:00", NY, now), utc("2027-07-05T13:00:00Z"));
    assert.equal(parseAt("2027-01-05T09:00:00+08:00", NY, now), utc("2027-01-05T01:00:00Z"));
    assert.equal(parseAt("2027-01-05T09:00:00Z", SH, now), utc("2027-01-05T09:00:00Z"));
    assert.equal(parseAt("2027-01-05T09:00:00-0500", SH, now), utc("2027-01-05T14:00:00Z"));
    assert.throws(
      () => parseAt("2026-12-15T09:00:00", SH, now),
      /已经过去了：现在是 2026-12-15 09:30/,
    );
    assert.throws(() => parseAt("明天早上", SH, now), /不是一个时间/);
    assert.throws(() => parseAt("2027-02-30T09:00", SH, now), /不存在/);
    assert.throws(() => parseAt("2027-01-05T25:00", SH, now), /不存在/);
  });

  test("时间的写法带星期", () => {
    assert.equal(formatTime(utc("2026-12-16T01:00:00Z"), SH), "2026-12-16 09:00（周三）");
    assert.equal(formatTime(utc("2026-12-16T01:00:00Z"), NY), "2026-12-15 20:00（周二）");
  });
});
