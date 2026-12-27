/** 用正式文档验证图、验收、订阅和数据补丁之间的契约。 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { visualReport } from "#examples";
import { compileDoc } from "#authoring/compile";
import { planPatch } from "#authoring/patch";
import { createDocRuntime, type ReadingView } from "./view.ts";
import { navigate } from "./data.ts";
import { diagram, measure, moduleRows, partitions, teamStructure } from "./diagram.ts";

function graph(view: ReadingView, id: string) {
  const node = view.nodes[id]!;
  return diagram(view, node.props, node.slots.default!);
}

test("一个任务驱动架构图、立体图和团队交接，读者各自选择，局部改行不会重建图", () => {
  const doc = compileDoc(visualReport);
  const runtime = createDocRuntime({ snapshot: doc });
  const a = runtime.createView(),
    b = runtime.createView();
  const { nodes, edges } = graph(a, "pipeline");
  const groups = partitions(nodes);
  assert.deepEqual(
    groups.map((g) => [g.title, g.members.length, g.state.text]),
    [
      ["资料", 1, "已完成"],
      ["解析", 2, "进行中"],
      ["检索", 1, "进行中"],
      ["应用", 2, "进行中"],
    ],
  );
  assert.deepEqual(
    moduleRows(groups, edges)!.map((r) => r.links.length),
    [2, 2, 2, 0],
  );
  assert.equal(
    moduleRows(groups, [...edges, { id: "back", props: { from: "quality", to: "ocr" } }]),
    undefined,
  );
  const team = graph(a, "handoff");
  assert.equal(teamStructure(team.nodes, team.edges)?.hub.id, "man");
  assert.equal(teamStructure(team.nodes, team.edges.slice(1)), undefined);
  a.dispatch({ nodeId: "pipeline", event: "select", value: "verify" });
  a.dispatch({ nodeId: "request", event: "step", value: "citation" });
  a.dispatch({ nodeId: "trend", event: "series", value: "passed" });
  assert.equal(a.state.task, "verify");
  assert.equal(b.state.task, "rotate");
  assert.equal(b.state.step, "hit");
  assert.equal(b.state.metric, "indexed");
  a.select("view.question", "q8");
  navigate(a, a.nodes.toProof!.props);
  assert.equal(a.state.question, "q2");
  assert.equal(a.state.page, "brief");
  assert.equal(b.state.page, "architecture");
  assert.equal(a.doc.seq, doc.seq);
  const calls: string[] = [];
  for (const name of ["pipeline", "request", "handoff", "trend", "proof", "pages"])
    a.subscribe(name, () => calls.push(name));
  const { snapshot, delta } = planPatch(doc, {
    idempotencyKey: "ocr",
    ops: [
      {
        op: "updateRow",
        datasetId: "tasks",
        rowId: "rotate",
        set: { status: "done", amount: 32, note: "页码已核对" },
        expectedVersion: 1,
      },
    ],
  });
  assert.equal(doc.nodes, snapshot.nodes);
  runtime.applyChanges([{ seq: snapshot.seq, delta }]);
  assert.deepEqual(calls.toSorted(), ["handoff", "pipeline", "request"]);
  assert.equal(a.state.task, "verify");
  assert.equal(a.state.step, "citation");
  const updated = graph(a, "pipeline");
  assert.equal(partitions(updated.nodes)[1]!.state.text, "已完成");
  assert.equal(updated.byId.get("ocr")!.props.detail, "页码已核对");
  assert.equal(graph(b, "handoff").byId.get("tuo")!.props.value, "32");
  assert.equal(measure(nodes.find((n) => n.id === "ocr")!.props).fraction, 0.75);
  assert.equal(measure(updated.byId.get("ocr")!.props).fraction, 1);
  runtime.dispose();
});

test("隐藏节点不留下孤立连线，节点和边上的视图绑定会通知父图", () => {
  const doc = compileDoc({
    title: "分支",
    source: `<FlowGraph id="g">
 <Node id="a" label="{{view.title}}"/>
 <Node id="b" visible="view.show" label="目标"/>
 <Edge id="link" from="a" to="b" label="{{view.explain}}"/>
 </FlowGraph>`,
    initial: { show: false },
  });
  const runtime = createDocRuntime({ snapshot: doc });
  const view = runtime.createView();
  let renders = 0;
  view.subscribe("g", () => renders++);
  assert.deepEqual(graph(view, "g").edges, []);
  view.select("view.title", "入口");
  view.select("view.show", true);
  view.select("view.explain", "双向确认");
  assert.equal(renders, 3);
  assert.equal(graph(view, "g").nodes[0]!.props.label, "入口");
  assert.equal(graph(view, "g").edges[0]!.props.label, "双向确认");
  runtime.dispose();
});

test("状态列可改名，任务数据只读声明的引用，缺失任务不从外层借字段", () => {
  const doc = compileDoc({
    title: "任务",
    source: `<FlowGraph id="g" bind:status="jobs" status="stage">
  <Node id="item" label="{{row.owner}}" value="{{row.amount}}"/>
  <Node id="missing" label="{{row.owner}}" status="todo"/>
 </FlowGraph>`,
    datasets: { jobs: { rows: { item: { owner: "成员", stage: "done", amount: 0 } } } },
  });
  const runtime = createDocRuntime({ snapshot: doc }),
    view = runtime.createView();
  const node = view.nodes.g!;
  const { byId } = diagram(view, node.props, node.slots.default!, { owner: "不可见" });
  assert.equal(byId.get("item")!.props.status, "done");
  assert.equal(byId.get("missing")!.props.label, "");
  assert.equal(byId.get("missing")!.props.status, "todo");
  assert.equal(measure(byId.get("item")!.props).text, "0");
  assert.equal(measure({ value: "-3", max: "1" }).fraction, 0);
  assert.deepEqual(measure({ value: "1340", max: "1000", unit: "页" }), {
    text: "1,340 / 1,000 页",
    fraction: 1,
  });
  assert.equal(measure({ value: "", max: "10" }).fraction, undefined);
  runtime.dispose();
});

test("写入时检查绑定、验收列与导航目标", () => {
  const datasets = { jobs: { rows: { a: { stage: "done" } } } };
  const check = (source: string) => compileDoc({ title: "无效声明", source, datasets });
  assert.throws(
    () =>
      check(
        '<FlowGraph id="g" bind:status="jobs"><Node id="a" label="{{row.unknown}}"/></FlowGraph>',
      ),
    /不存在的列/,
  );
  assert.throws(() => check('<Repeat id="r" rows="jobs" variant="checks"/>'), /没有列/);
  assert.throws(
    () => check('<Field id="nav" type="button" bind:value="view.page" label="跳转"/>'),
    /default/,
  );
  assert.throws(() => check('<FlowGraph id="g" kind="sequence" bind:step="jobs.stage"/>'), /view/);
});
