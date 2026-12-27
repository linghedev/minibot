/** 核对历史记录的定位不混用业务行 ID 和汇总表生成的分组 ID。 */
import test from "node:test";
import assert from "node:assert/strict";
import { highlightedRow } from "./data.ts";
import { summarize } from "#model/summary";

test("同一笔收入定位到明细行和正确的汇总月份，删除记录不误选其他组", () => {
  const rows = [
    { id: "R1", values: { month: "一月", income: 90 } },
    { id: "R2", values: { month: "二月", income: 21 } },
    { id: "R3", values: { month: "一月", income: 60 } },
  ];
  const plan = { group: "month", x: "month", fields: ["income"], kind: "sum" as const };
  const grouped = summarize(
    plan,
    rows.map((row) => row.values),
  ).toReversed();
  const target = highlightedRow("R3", rows, grouped, plan);
  assert.equal(grouped.find((item) => item.id === target)?.values.income, 150);
  assert.equal(highlightedRow("R3", rows, rows), "R3");
  assert.equal(highlightedRow("group1", rows, grouped, plan), undefined);
});
