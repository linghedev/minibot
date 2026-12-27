/** 从团队进度报告构造真实补丁，核对每次对照使用的值和被定位的组件。 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { compileDoc, expandTree, planPatch, type Operation } from "@minibot/doc";
import { launchReport } from "@minibot/doc/examples";
import { revisionEdits, revisionGroups } from "./history.logic.ts";

const first = compileDoc(launchReport);
function edits(...ops: Operation[]) {
  const { snapshot, inverse } = planPatch(first, { idempotencyKey: "change", expectedSeq: 1, ops });
  return revisionEdits({ snapshot, inverse, disabled: [] });
}

test("正文与数据同时改动时，对照显示两个时间的计算结果，同一行关联架构图、指标和任务", () => {
  const nodeId = first.nodes.summary!.slots.default![0]!;
  const [text, data] = edits(
    {
      op: "updateNode",
      nodeId,
      expectedVersion: 1,
      set: { text: "还剩 **{{calc.remaining}} 张**。" },
    },
    {
      op: "updateRow",
      datasetId: "tasks",
      rowId: "rotate",
      expectedVersion: 1,
      set: { remaining: 3, status: "done" },
    },
  );
  assert.match(text!.before!, /^最后一批扫描件还剩 8 张/);
  assert.equal(text!.after, "还剩 3 张。");
  assert.deepEqual(text!.highlight!.nodes, [nodeId]);
  assert.match(data!.before!, /进行中/);
  assert.match(data!.after!, /已完成/);
  assert.equal(data!.highlight!.rowId, "rotate");
  const nodes = data!.highlight!.nodes;
  const tree = expandTree(first);
  assert.ok(nodes.some((id) => tree[id]?.type === "Repeat" && tree[id]?.props.rows === "tasks"));
  for (const name of ["pipeline", "completed", "pending"])
    assert.ok(
      nodes.some((id) => id.startsWith(name)),
      name,
    );
  assert.ok(!nodes.some((id) => id.startsWith("checks")));
});

test("没有表格的验收数据仍能通过命名公式定位到问答指标", () => {
  const [data] = edits({
    op: "updateRow",
    datasetId: "tests",
    rowId: "acceptance",
    expectedVersion: 1,
    set: { passed: 20 },
  });
  assert.equal(data!.before, "通过数 19");
  assert.equal(data!.after, "通过数 20");
  assert.ok(data!.highlight!.nodes.some((id) => id.startsWith("checks")));
});

test("初始内容没有上一个版本，删除记录保留删除前的业务值", () => {
  assert.deepEqual(revisionEdits({ snapshot: first, disabled: [] }), []);
  const [deleted] = edits({
    op: "deleteRow",
    datasetId: "tasks",
    rowId: "index",
    expectedVersion: 1,
  });
  assert.match(deleted!.before!, /待处理/);
  assert.equal(deleted!.after, undefined);
});
const entry = (seq: number) => ({
  seq,
  author: "小满",
  authorId: "bot1",
  createdAt: 120_000 + seq,
});
test("只折叠同一分钟、同一身份的连续写入，保留初始记录和主动留档", () => {
  const list = [
    entry(10),
    entry(9),
    { ...entry(8), authorId: "bot2" },
    entry(7),
    { ...entry(6), published: true },
    entry(5),
    entry(4),
    { ...entry(3), createdAt: 119_990 },
    { ...entry(2), createdAt: 119_980 },
    { ...entry(1), createdAt: 119_970 },
  ];
  assert.deepEqual(
    revisionGroups(list).map((group) => group.map((item) => item.seq)),
    [[10, 9], [8], [7], [6], [5, 4], [3, 2], [1]],
  );
  assert.equal(revisionGroups([entry(15), entry(12)]).length, 2);
});
test("任务由待处理转为进行中时，不标记数值未变的已完成计数", () => {
  const [assignment] = edits({
    op: "updateRow",
    datasetId: "tasks",
    rowId: "index",
    expectedVersion: 1,
    set: { status: "active" },
  });
  assert.ok(!assignment!.highlight!.nodes.includes("completed"));
  assert.ok(assignment!.highlight!.nodes.includes("pipeline"));
});

test("对照栏沿用文档里的列名", () => {
  const doc = compileDoc({
    title: "订单",
    source: '<Table id="orders" rows="stock" columns="price" labels="含税金额"/>',
    datasets: { stock: { rows: { r1: { price: 32 } } } },
  });
  const { snapshot, inverse } = planPatch(doc, {
    idempotencyKey: "price",
    ops: [
      { op: "updateRow", datasetId: "stock", rowId: "r1", expectedVersion: 1, set: { price: 46 } },
    ],
  });
  const [edit] = revisionEdits({ snapshot, inverse, disabled: [] });
  assert.equal(edit!.before, "含税金额 32");
  assert.equal(edit!.after, "含税金额 46");
});

test("修改审批说明时，即使按钮同名也能对照操作内容", () => {
  const [edit] = edits({
    op: "declare",
    set: {
      actions: { release: { ...first.actions.release!, intent: "通知负责人复核上线结果。" } },
    },
  });
  assert.match(edit!.before!, /确认二十条验收/);
  assert.equal(edit!.after, "操作说明 通知负责人复核上线结果。");
});
