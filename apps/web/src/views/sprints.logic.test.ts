/** 固定日期分组和事项计数的约定。 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { period, progress } from "./sprints.logic.ts";
test("首尾两天都算当前", () => {
  const plan = { start: "2026-12-28", end: "2026-12-31" };
  assert.deepEqual(
    ["2026-12-27", plan.start, plan.end, "2027-01-01"].map((d) => period(plan, d)),
    ["即将开始", "当前", "当前", "历史"],
  );
});
test("按件计进度，工时单独合计", () => {
  assert.deepEqual(progress([]), { done: 0, hours: 0, percent: 0 });
  const item = { id: "a", sprintId: "p", title: "测试", ownerId: null };
  assert.deepEqual(
    progress([
      { ...item, status: "done", hours: 0.1 },
      { ...item, id: "b", status: "doing", hours: 0.2 },
    ]),
    { done: 1, hours: 0.3, percent: 50 },
  );
});
