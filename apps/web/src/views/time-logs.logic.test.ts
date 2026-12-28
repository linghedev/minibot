import assert from "node:assert/strict";
import { test } from "node:test";
import { allLogs, duration, summarize, weekRange } from "./time-logs.logic.ts";
test("跨年周含首尾，成员和事项可组合筛选，合计不丢分钟", () => {
  const range = weekRange(new Date(2027, 0, 3));
  assert.deepEqual(range, { from: "2026-12-28", to: "2027-01-03" });
  const first = {
    id: "1",
    date: range.from,
    item: "交付",
    minutes: 45,
    memberId: "a",
    memberName: "甲",
    note: "",
  };
  const rows = [
    first,
    { ...first, id: "2", date: range.to },
    { ...first, id: "3", memberId: "b" },
    { ...first, id: "4", item: "讨论" },
    { ...first, id: "5", date: "2027-01-04" },
  ];
  assert.deepEqual(summarize(rows, { ...allLogs, ...range }).items, [
    ["交付", 135],
    ["讨论", 45],
  ]);
  const result = summarize(rows, { ...range, memberId: "a", item: "交付" });
  assert.deepEqual(result.rows, rows.slice(0, 2));
  assert.equal(duration(result.minutes), "1 小时 30 分钟");
  assert.equal(duration(1500), "25 小时");
  assert.equal(duration(0), "0 分钟");
});
