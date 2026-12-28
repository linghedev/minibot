import assert from "node:assert/strict";
import { test } from "node:test";
import type { Routine } from "@minibot/protocol/api";
import { calendarDays, shift, overdue, planned, examples } from "./calendar.logic.ts";

test("周一开始，月末翻页和闰日", () => {
  const week = calendarDays("2027-01-03", false);
  assert.equal(week[0], "2026-12-28");
  assert.equal(week[6], "2027-01-03");
  assert.equal(shift("2027-01-31", 0, 1), "2027-02-01");
  assert.ok(calendarDays("2028-02-01", true).includes("2028-02-29"));
  assert.equal(calendarDays("2026-08-01", true).length, 42);
});
test("当天与已完成事项不逾期", () => {
  const item = examples("2026-12-28", "member:a", "bot:b")[0]!;
  assert.equal(overdue(item, item.day), false);
  assert.equal(overdue(item, "2026-12-28"), true);
  assert.equal(overdue({ ...item, done: true }, "2026-12-28"), false);
});
test("按任务时区展开未来计划，按本地日期合并，跳过停用与过期一次性计划", () => {
  const days = calendarDays("2027-01-04", false);
  const r: Routine = {
    id: "r",
    botId: "b",
    name: "同步",
    instruction: "同步",
    enabled: true,
    chatId: "c",
    count: 0,
    nextAt: Date.parse("2026-12-01T00:00Z"),
    schedule: { kind: "cron", cron: "0 * * * *", timezone: "Asia/Shanghai", text: "每小时" },
  };
  const rows = planned(r, days);
  assert.equal(rows.length, 7);
  assert.ok(rows.every((e) => e.times.length === 24 && !e.more));
  const dense = planned(
    { ...r, schedule: { kind: "cron", cron: "* * * * *", timezone: "UTC", text: "每分钟" } },
    days,
  );
  assert.equal(dense.length, 7);
  assert.ok(dense.every((e) => e.more && e.times.length === 24 && e.times[0] === "00:00"));
  assert.deepEqual(planned({ ...r, enabled: false }, days), []);
  assert.deepEqual(
    planned({ ...r, schedule: { kind: "once", at: r.nextAt!, timezone: "UTC" } }, days),
    [],
  );
});
