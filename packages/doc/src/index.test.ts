/** 独立宿主测试。没有 HTTP、模型、React 或 minibot 应用依赖。 */
import { test } from "node:test";
import assert from "node:assert/strict";
import {
  checkInputs,
  compileDoc,
  createDocRuntime,
  DocConflict,
  planPatch,
  patchSchema,
  loadSnapshot,
  applyDelta,
  queryData,
  calculator,
  expandTree,
} from "./index.ts";
import { launchReport, profitReport, quotation } from "./examples.ts";

test("两个视图各自筛选，1000 行改一行只通知绑定的组件，缺口不部分应用", () => {
  const tasks = Object.fromEntries(
    Array.from({ length: 1000 }, (_, i) => [
      "task" + i,
      { title: "任务" + i, owner: "阿禾", status: "todo" },
    ]),
  );
  const doc = compileDoc({
    ...launchReport,
    datasets: {
      ...launchReport.datasets,
      tasks: {
        rows: tasks,
        columns: { title: "text", status: "text", owner: "text", remaining: "number" },
      },
      ...profitReport.datasets,
    },
    source: launchReport.source + '\n<Chart id="other" rows="ledger" x="month" y="profit"/>',
  });
  const runtime = createDocRuntime({ snapshot: doc }),
    a = runtime.createView(),
    b = runtime.createView();
  const ids = Object.entries(a.nodes);
  const repeat = ids.find(([, n]) => n.type === "Repeat")![0],
    counter = ids.find(([, n]) => n.props.value?.includes("calc.done"))![0];
  const calls: string[] = [];
  for (const id of [repeat, "pipeline", counter, "other"]) a.subscribe(id, () => calls.push(id));
  a.dispatch({ nodeId: "owner", event: "change", value: "阿禾" });
  assert.equal(b.state.owner, undefined);
  assert.deepEqual(calls, [repeat]);
  calls.length = 0;
  const { delta, snapshot, inverse } = planPatch(doc, {
    idempotencyKey: "a",
    ops: [
      {
        op: "updateRow",
        datasetId: "tasks",
        rowId: "task0",
        set: { status: "done" },
        expectedVersion: 1,
      },
    ],
  });
  assert.equal(Object.keys(delta.rows.tasks!).length, 1);
  assert.equal(snapshot.nodes, doc.nodes);
  assert.equal(doc.datasets.tasks!.rows.task0!.version, 1);
  assert.deepEqual(applyDelta(snapshot, inverse, doc.seq), doc);
  assert.equal(
    runtime.applyChanges([
      { seq: 2, delta },
      { seq: 4, delta },
    ]).status,
    "gap",
  );
  assert.equal(a.doc.seq, 1);
  assert.equal(runtime.applyChanges([{ seq: 2, delta }]).status, "applied");
  assert.equal(runtime.applyChanges([{ seq: 2, delta }]).status, "duplicate");
  assert.deepEqual(calls.toSorted(), [repeat, "pipeline", counter].toSorted());
  assert.equal(a.evaluate("calc.done"), 1);
  assert.equal(b.evaluate("calc.total"), 1000);
  assert.equal(a.state.owner, "阿禾");
  a.dispose();
  runtime.dispose();
  assert.throws(() => runtime.createView());
});

test("引用、语法、原型、组件循环和非法标签在写入前拒绝", () => {
  for (const source of [
    "<script>alert(1)</script>",
    '<Section id="constructor"/>',
    '<Table rows="a"/>',
    "<Section><Grid></Section>",
    '<FlowGraph id="g"><Edge from="a" to="b"/></FlowGraph>',
    '<Value value="{{unknown.missing}}"/>',
    '<Section id="a"/><Grid id="a"/>',
    '<Value style="color:red"/>',
    '<Field id="a" bind:value="tasks.amount"/>',
  ]) {
    assert.throws(() => compileDoc({ title: "测试", source }), source);
  }
  assert.throws(
    () => compileDoc({ title: "公式", source: "正文", formulas: { a: "calc.b", b: "calc.a" } }),
    /循环/,
  );
  assert.throws(
    () =>
      compileDoc({
        title: "嵌套",
        source: "<Box/>",
        components: {
          Box: { version: "1.0.0", description: "嵌套", fallback: "不可用", source: "<Box/>" },
        },
      }),
    /循环/,
  );
  const doc = compileDoc({ title: "代码", source: "```html\n<NotRegistered/>\n```\n`<Text/>`" });
  assert.equal(doc.nodes.auto_1!.type, "Markdown");
  assert.throws(() => loadSnapshot({ ...doc, formatVersion: 2 }));
});

test("结构操作保持稳定 ID，删除引用目标或写错列类型整批失败", () => {
  const doc = compileDoc(launchReport);
  const change = (ops: unknown[]) =>
    planPatch(doc, patchSchema.parse({ idempotencyKey: "s", expectedSeq: 1, ops }));
  assert.throws(() => change([{ op: "remove", nodeId: "scan", expectedVersion: 1 }]), /缺少顶点/);
  assert.throws(
    () =>
      change([{ op: "updateNode", nodeId: "summary", expectedVersion: 2, set: { title: "过期" } }]),
    DocConflict,
  );
  assert.throws(
    () =>
      change([
        { op: "remove", nodeId: "release", expectedVersion: 1 },
        {
          op: "updateRow",
          datasetId: "tasks",
          rowId: "rotate",
          expectedVersion: 1,
          set: { remaining: "八" },
        },
      ]),
    /number/,
  );
  assert.ok(doc.nodes.release);
  const { snapshot } = change([
    { op: "move", nodeId: "owner", parent: "delivery", expectedVersion: 1 },
    {
      op: "replace",
      nodeId: "release",
      expectedVersion: 1,
      source: '<Action id="release" request="release"/>',
    },
    { op: "insert", source: '<Section id="extra">补充</Section>', before: "summary" },
  ]);
  assert.equal(snapshot.roots[0], "extra");
  assert.equal(snapshot.nodes.release!.version, 2);
  assert.equal(snapshot.nodes.delivery!.slots.default!.at(-1), "owner");
  assert.ok(loadSnapshot(snapshot));
});

test("汇总钻取、过滤关联、条件计算和列投影", () => {
  const doc = compileDoc(profitReport);
  const calc = calculator(doc, { month: "2 月" });
  assert.equal(calc("sumif(ledger.month,view.month,ledger.profit)"), 32);
  assert.equal(calc("calc.profit"), calc("sum(ledger.profit)"));
  assert.equal(calc("if(true, 1/0, 99)"), null);
  assert.equal(calc('lookup(ledger._id,"m1",ledger.profit)'), 22);
  assert.equal(
    queryData(doc.datasets, { dataset: "ledger", aggregate: "sum", field: "profit" }).groups?.[0]
      ?.value,
    calc("calc.profit"),
  );
  assert.deepEqual(
    queryData(doc.datasets, {
      dataset: "ledger",
      sort: "profit",
      descending: true,
      limit: 1,
      columns: ["profit"],
    }).rows?.[0]?.values,
    { profit: 82 },
  );
  const launch = compileDoc(launchReport);
  assert.equal(calculator(launch)(launch.actions.release!.when!), false);
});

test("声明式组件参数不能注入标签，两处同名子节点独立", () => {
  const doc = compileDoc({
    title: "组件",
    source:
      '<Panel id="p" heading="一个 &lt;Action/&gt;"><Slot name="details">详细</Slot></Panel><Panel id="b" heading="另一个"/>',
    components: {
      Panel: {
        version: "1.0.0",
        description: "面板",
        fallback: "面板",
        inputs: ["heading"],
        slots: ["details"],
        source: '<Section id="body" title="{{props.heading}}"><Outlet name="details"/></Section>',
      },
    },
  });
  const nodes = expandTree(doc);
  assert.equal(Object.values(nodes).filter((n) => n.type === "Section").length, 2);
  assert.equal(Object.values(nodes).filter((n) => n.type === "Action").length, 0);
});

test("表单只提交允许输入，阅读器不会自行派发动作", async () => {
  const doc = compileDoc(quotation);
  const action = doc.actions.offer!;
  const values = { amount: 6, vendor: "供应商", delivery: "2026-12-29" };
  for (const invalid of [
    { ...values, amount: -1 },
    { ...values, delivery: "2026-02-30" },
    { ...values, target: "unknown" },
    {},
  ])
    assert.throws(() => checkInputs(action, invalid));
  const runtime = createDocRuntime({ snapshot: doc });
  await assert.rejects(runtime.createView().request("quote", values, "key"), /查看/);
  let requests = 0;
  const view = runtime.createView({
    onRequest: async (input) => {
      requests++;
      assert.deepEqual(input.inputs, values);
      return {
        id: "receipt",
        status: "waiting",
        message: "已提交",
        nodeId: input.nodeId,
        updatedAt: "now",
      };
    },
  });
  assert.equal(requests, 0);
  assert.equal((await view.request("quote", values, "key")).id, "receipt");
  assert.equal(requests, 1);
});
