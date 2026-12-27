/** 进度与业务事件的差异、局部定义、嵌套 Markdown 与数据查询语义。 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { compileDoc } from "#authoring/compile";
import { planPatch } from "#authoring/patch";
import { progressSchema } from "#schema/index";
import { progressPatch } from "./progress.ts";
import { queryData } from "./query.ts";
test("一万个采样点合并成每行一个操作，状态和版本不能混入采样", () => {
  const batch = progressSchema.parse({
    datasetId: "tasks",
    field: "percent",
    idempotencyKey: "interval",
    samples: Array.from({ length: 10000 }, (_, i) => ({
      rowId: i % 2 ? "one" : "two",
      expectedVersion: 1,
      value: i,
    })),
  });
  const patch = progressPatch(batch);
  assert.equal(patch.ops.length, 2);
  const doc = compileDoc({
    title: "进度",
    source: '<Table id="tasks" rows="tasks"/>',
    datasets: { tasks: { rows: { one: { percent: 0 }, two: { percent: 0 } } } },
  });
  const latest = planPatch(doc, patch).snapshot;
  assert.equal(latest.datasets.tasks!.rows.one!.values.percent, 9999);
  assert.equal(latest.datasets.tasks!.rows.two!.version, 2);
  assert.throws(
    () =>
      progressPatch({
        ...batch,
        samples: [...batch.samples, { rowId: "two", expectedVersion: 2, value: 5 }],
      }),
    /基础版本/,
  );
  assert.equal(
    progressSchema.safeParse({
      ...batch,
      samples: [{ rowId: "one", expectedVersion: 1, value: "done" }],
    }).success,
    false,
  );
});
test("按名更新一个公式，保留其他声明，禁止删除仍有节点使用的公式", () => {
  const doc = compileDoc({
    title: "利润",
    source: '<Value id="profit" value="{{calc.profit}}"/>',
    formulas: { profit: "5+1", ratio: "6/7" },
  });
  const change = (value: string | null) =>
    planPatch(doc, {
      expectedSeq: 1,
      idempotencyKey: "formula",
      ops: [{ op: "declare", set: { formulas: { profit: value } } }],
    }).snapshot;
  assert.deepEqual(change("5+2").formulas, { profit: "5+2", ratio: "6/7" });
  assert.equal(doc.formulas.profit, "5+1");
  assert.throws(() => change(null), /找不到公式/);
});
test("保留章节里的嵌套列表、代码缩进和围栏中的标签", () => {
  const text = "- 进度\n  - 验收\n\n```ts\n  <Action />\n```";
  const doc = compileDoc({
    title: "开发手册",
    source: "<Section>\n  " + text.replaceAll("\n", "\n  ") + "\n</Section>",
  });
  assert.equal(Object.values(doc.nodes).find((n) => n.type === "Markdown")!.props.text, text);
});
test("查询按行 ID 定位和投影，搜索只匹配返回列", () => {
  const doc = compileDoc({
    title: "订单",
    source: "订单",
    datasets: {
      sales: {
        rows: { first: { name: "Box", code: "other" }, second: { name: "Pen", code: "item" } },
      },
    },
  });
  const page = queryData(doc.datasets, {
    dataset: "sales",
    columns: ["_id", "name"],
    where: { _id: "first" },
    search: "boX",
  });
  assert.deepEqual(page.rows?.[0]?.values, { _id: "first", name: "Box" });
  assert.equal(
    queryData(doc.datasets, { dataset: "sales", columns: ["name"], search: "other" }).total,
    0,
  );
});
