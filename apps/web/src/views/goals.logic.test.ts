/** 截止日当天仍可完成，单项超额不补足另一项。 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { goalStatus } from "./goals.logic.ts";

const status = (current: number, day: number) =>
  goalStatus(
    {
      deadline: "2026-12-27",
      results: [
        { name: "文档", current: 12, target: 10 },
        { name: "访问", current, target: 1000 },
      ],
    },
    new Date(2026, 11, day, 23),
  );
test("按结果平均，完成后取消逾期", () => {
  assert.deepEqual(status(500, 27), { progress: 75, overdue: false });
  assert.deepEqual(status(999, 28), { progress: 99, overdue: true });
  assert.deepEqual(status(1000, 28), { progress: 100, overdue: false });
});
