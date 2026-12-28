/** 用固定的业务数据验证条件语义，不依赖时钟或网络。 */
import assert from "node:assert/strict";
import { test } from "node:test";
import type { WatchRule } from "@minibot/protocol";
import type { Fields, SourceData } from "./data.ts";
import { evaluateWatch } from "./watch.ts";

const row = (fields: Fields): SourceData => ({ link: "", fields });
const list = (...rows: [string, Fields][]): SourceData => ({
  link: "",
  fields: { count: rows.length },
  items: rows.map(([id, fields]) => ({ id, fields })),
});
function notified(condition: WatchRule["condition"], ...samples: SourceData[]) {
  let state = evaluateWatch(samples[0]!, condition, null);
  assert.equal(state.notice, undefined);
  const notices: number[] = [];
  for (const [index, sample] of samples.entries()) {
    state = evaluateWatch(sample, condition, state.snapshot);
    if (state.notice) notices.push(index);
  }
  return notices;
}

test("相同记录和键重新排序保持静默；替换记录时可区分新增和内容变化", () => {
  const samples = [
    list(["a", { 名称: "甲", 价格: 10 }], ["b", { 名称: "乙" }]),
    list(["b", { 名称: "乙" }], ["a", { 价格: 10, 名称: "甲" }]),
    list(["a", { 名称: "甲", 价格: 12 }], ["b", { 名称: "乙" }]),
    list(["a", { 名称: "甲", 价格: 12 }], ["c", { 名称: "丙" }]),
    list(["c", { 名称: "丙" }]),
  ];
  assert.deepEqual(notified({ kind: "changed" }, ...samples), [2, 3, 4]);
  assert.deepEqual(notified({ kind: "changed", field: "名称" }, ...samples), [3, 4]);
  assert.deepEqual(notified({ kind: "added" }, ...samples), [3]);
  assert.deepEqual(notified({ kind: "changed", field: "count" }, ...samples), [4]);
});

test("全文和指定字段均按字面匹配，每次从未匹配变为匹配才提醒", () => {
  const samples = [
    list(),
    list(["a", { 状态: "待处理", 备注: "已受理" }]),
    list(["a", { 状态: "已受理", 备注: "示例" }]),
    list(["a", { 状态: "已受理", 备注: "更新" }]),
    list(["a", { 状态: "待处理", 备注: "更新" }]),
    list(["a", { 状态: "已受理", 备注: "更新" }]),
  ];
  assert.deepEqual(notified({ kind: "contains", text: "受理" }, ...samples), [1, 5]);
  assert.deepEqual(notified({ kind: "contains", field: "状态", text: "受理" }, ...samples), [2, 5]);
  assert.deepEqual(
    notified({ kind: "equals", field: "状态", value: "已受理" }, ...samples),
    [2, 5],
  );
  assert.deepEqual(notified({ kind: "contains", text: ".*" }, ...samples), []);
  assert.deepEqual(
    notified(
      { kind: "contains", text: "提醒" },
      row({ content: "提醒" }),
      row({ content: "提醒两次" }),
    ),
    [],
  );
});

test("普通表格中的 conclusion 字段不能当成 GitHub 检查结论", () => {
  const condition = { kind: "equals", field: "conclusion", value: "failure" } as const;
  const before = evaluateWatch(row({ conclusion: "success" }), condition, null);
  const hit = evaluateWatch(row({ conclusion: "failure" }), condition, before.snapshot);
  assert.equal(hit.notice, "来源已匹配指定文字。");
});

test("数字允许 0 和明确的十进制文本，缺字段、空值、多值和无效降幅基准报错", () => {
  const samples = [10, "9.00", 8, "10", 0].map((value) => row({ 价格: value }));
  assert.deepEqual(notified({ kind: "lte", field: "价格", value: 9 }, ...samples), [1, 4]);
  assert.deepEqual(notified({ kind: "gte", field: "价格", value: 10 }, ...samples), [3]);
  const condition = { kind: "drop", field: "价格", percent: 10 } as const;
  for (const bad of [
    row({}),
    row({ 价格: null }),
    row({ 价格: false }),
    row({ 价格: "" }),
    row({ 价格: "10%" }),
    row({ 价格: 0 }),
    row({ 价格: -1 }),
    list(["a", { 价格: 1 }], ["b", { 价格: 2 }]),
    list(["a", { 价格: 1 }], ["b", {}]),
  ])
    assert.throws(() => evaluateWatch(bad, condition, null), /字段|初始值/);
  assert.throws(() => evaluateWatch(row({}), { kind: "changed", field: "toString" }, null), /字段/);
});

const price = (value: number) => row({ 价格: value });

test("相对降幅按初始值比较，恰好达到小数阈值时也命中", () => {
  const drop = { kind: "drop", field: "价格", percent: 80 } as const;
  assert.deepEqual(notified(drop, price(1), price(0.21), price(0.2), price(0.19)), [2]);
  assert.deepEqual(notified({ ...drop, percent: 100 }, price(10), price(0.00001), price(0)), [2]);
  assert.deepEqual(
    notified({ ...drop, percent: 10 }, ...[100, 98, 90, 90, 100, 89].map(price)),
    [2, 5],
  );
});
