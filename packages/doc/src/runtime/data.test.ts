/** 核对历史记录的定位不混用业务行 ID 和汇总表生成的分组 ID。 */
import test from "node:test";
import assert from "node:assert/strict";
import { compileDoc } from "#authoring/compile";
import { chartData, dashboardSeries, highlightedRow } from "./data.ts";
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

test("看板按列配对目标和基准，缺失不当零，负增量、零值与源行的身份保留", () => {
  const p = {
    variant: "dashboard",
    x: "day",
    y: "amount,count",
    labels: "金额,份数",
    targets: "120,8",
    units: "元,份",
    baseline: "100,0",
  };
  const rows = [
    { id: "d1", values: { day: "周一", amount: 105, count: 0 } },
    { id: "d2", values: { day: "周二", amount: null, count: 6 } },
    { id: "d3", values: { day: "周三", amount: 117, count: 5 } },
  ];
  const chart = chartData(p, { day: "text", amount: "number", count: "number" }, rows);
  const metrics = dashboardSeries(p, chart);
  assert.deepEqual(
    metrics.map(({ label, unit, target }) => [label, unit, target]),
    [
      ["金额", "元", 120],
      ["份数", "份", 8],
    ],
  );
  assert.deepEqual(
    metrics.map((m) => m.series.map((s) => s.delta)),
    [
      [5, null, null],
      [0, 6, -1],
    ],
  );
  assert.equal(chart.data[1], rows[1]);
  assert.equal(chart.data[2]!.values.count, 5);
  assert.equal(dashboardSeries({}, chart)[0]!.series[0]!.delta, null);
});

const build = (attributes: string) =>
  compileDoc({
    title: "看板校验",
    datasets: { ledger: { rows: { a: { day: "周一", n: 0, m: 1 } } } },
    source: `<Chart id="chart" variant="dashboard" rows="ledger" x="day" ${attributes}/>`,
  });
test("拒绝不匹配的基准、非数值的指标和错误的联动目标", () => {
  assert.throws(() => build('y="n,m" baseline="1"'), /baseline/);
  assert.throws(() => build('y="n,m" targets="1,无"'), /targets/);
  assert.throws(() => build('y="day"'), /数值/);
  assert.throws(() => build('y="n" kind="pie"'), /面积/);
  assert.throws(() => build('y="n" baseline="0" descending="true"'), /正序/);
  assert.throws(() => build('y="m" bind:series="row.x"'), /view/);
});
