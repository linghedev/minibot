/** 分享时只输出已授权的节点、记录、字段和聚合，不发送计算定义和执行入口。 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { compileDoc, createDocRuntime, loadSnapshot, planPatch } from "@minibot/doc";
import { launchReport, profitReport, quotation, visualReport } from "@minibot/doc/examples";
import { freezeScope, projectShare } from "./projection.ts";

test("整份分享能在独立运行时加载，汇总变化保留个人筛选，不能把公式改成另一列", () => {
  const doc = compileDoc(profitReport);
  const ids = { ledger: "income" };
  const scope = freezeScope(doc, { actions: ["review"] }, ids);
  const shared = loadSnapshot(projectShare(doc, scope, ids));
  const runtime = createDocRuntime({ snapshot: shared });
  const view = runtime.createView();
  view.select("view.month", "4 月");
  const profit = Object.values(shared.nodes).find(
    (x) => x.props.label === "累计利润" && x.props.value,
  )!;
  const expression = profit.props.value!.slice(2, -2);
  assert.equal(view.evaluate(expression), 586);
  const next = planPatch(doc, {
    idempotencyKey: "correct",
    ops: [
      {
        op: "updateRow",
        datasetId: "ledger",
        rowId: "m1",
        expectedVersion: 1,
        set: { income: 78 },
      },
    ],
  }).snapshot;
  runtime.reset(projectShare(next, scope, ids));
  assert.equal(view.evaluate(expression), 587);
  assert.equal(view.state.month, "4 月");
  assert.throws(
    () => projectShare({ ...doc, formulas: { profit: "sum(ledger.income)" } }, scope, ids),
    /授权/,
  );
  assert.throws(() => projectShare(doc, scope, { ledger: "private" }), /授权/);
  assert.doesNotMatch(JSON.stringify(shared), /复核读者|sum\(ledger/);
  runtime.dispose();
});

test("只选架构图时既不下发额外任务，也不下发负责人和详情", () => {
  const doc = compileDoc(launchReport),
    ids = { tasks: "tasks", tests: "tests" };
  doc.datasets.tasks!.rows.private = {
    values: { title: "客户秘密", owner: "不可见", status: "active" },
    version: 1,
  };
  const scope = freezeScope(doc, { actions: [], roots: ["pipeline"] }, ids);
  const shared = projectShare(doc, scope, ids);
  assert.deepEqual(shared.datasets.tasks!.rows.verify?.values, { status: "active" });
  assert.doesNotMatch(JSON.stringify(shared), /客户秘密|小蓝|private|剩余/);
  assert.deepEqual(Object.keys(shared.datasets), ["tasks"]);
  assert.ok(loadSnapshot(projectShare(doc, freezeScope(doc, { actions: ["release"] }, ids), ids)));
});
test("固定筛选后分组，只有聚合值离开服务端，明细也只能看到授权范围", () => {
  const doc = compileDoc({
    title: "公开的业务",
    source:
      '<Chart id="report" rows="transactions" group="month" x="month" y="income" filter:team="外部"/><Table id="list" rows="transactions" columns="month" filter:team="外部"/>',
    datasets: {
      transactions: {
        rows: {
          first: { month: "七月", income: 50, team: "外部", secret: "敏感信息" },
          second: { month: "七月", income: 24, team: "外部" },
          internal: { month: "八月", income: 500, team: "内部" },
        },
      },
    },
  });
  const sources = { transactions: "t" };
  const scope = freezeScope(doc, { actions: [], roots: ["report"] }, sources);
  const summary = projectShare(doc, scope, sources);
  assert.deepEqual(
    Object.values(summary.datasets.transactions!.rows).map((row) => row.values),
    [{ month: "七月", income: 74 }],
  );
  assert.doesNotMatch(JSON.stringify(summary), /first|second|internal|敏感信息|八月/);
  const two = projectShare(doc, freezeScope(doc, { actions: [] }, sources), sources);
  assert.doesNotMatch(JSON.stringify(two), /internal|敏感信息|八月/);
  assert.ok(loadSnapshot(two));
  const changed = structuredClone(doc);
  changed.nodes.report!.props["filter:team"] = "内部";
  assert.throws(() => projectShare(changed, scope, sources), /授权/);
});

test("未授权表单不暴露字段、选项或业务规则，允许提交才保留输入", () => {
  const doc = compileDoc(quotation);
  const readOnly = projectShare(doc, freezeScope(doc, { actions: [] }, {}), {});
  assert.doesNotMatch(JSON.stringify(readOnly), /供应商|登记采购报价|含税总价（元）/);
  const open = projectShare(doc, freezeScope(doc, { actions: ["offer"] }, {}), {});
  assert.ok(open.actions.offer?.inputs.vendor);
  assert.doesNotMatch(JSON.stringify(open), /登记采购报价/);
  assert.ok(loadSnapshot(open));
});

test("单独分享按地区汇总的表格，仅保留分组值和合计，筛选和明细列仍受原范围约束", () => {
  const doc = compileDoc({
    title: "按区域结算",
    source:
      '<Table id="totals" rows="orders" group="region" field="profit" aggregate="sum" filter:region="view.region" bind:select="view.region"/>',
    datasets: {
      orders: {
        rows: {
          first: { region: "苏州", profit: 15, secret: "绝密订单", cost: 400 },
          second: { region: "苏州", profit: -3, cost: 120 },
          third: { region: "嘉兴", profit: 80, cost: 250 },
        },
      },
    },
  });
  const ids = { orders: "source" };
  const shared = loadSnapshot(projectShare(doc, freezeScope(doc, { actions: [] }, ids), ids));
  assert.deepEqual(
    Object.values(shared.datasets.orders!.rows).map((r) => r.values),
    [
      { region: "苏州", profit: 12 },
      { region: "嘉兴", profit: 80 },
    ],
  );
  assert.doesNotMatch(JSON.stringify(shared), /first|second|third|绝密订单|cost/);
  assert.equal(shared.nodes.totals!.props.selectBy, "region");
  assert.equal(shared.nodes.totals!.props["filter:region"], "view.region");
});

test("图形分享仅带声明的任务字段和行，新增行绑定必须重新授权", () => {
  const doc = compileDoc({
    title: "选择性分享",
    source: `<FlowGraph id="g" bind:status="work" bind:select="view.task">
    <Node id="n" taskId="public" value="{{row.amount}}" max="40" owner="{{row.owner}}" visible="row.shown"/>
   </FlowGraph>`,
    datasets: {
      work: {
        rows: {
          public: {
            status: "active",
            owner: "小满",
            shown: true,
            amount: 21,
            notes: "内部说明",
            title: "保密目标",
          },
          private: {
            status: "done",
            owner: "阿拓",
            shown: true,
            amount: 42,
            notes: "不公开",
            title: "其他目标",
          },
        },
      },
    },
  });
  const ids = { work: "work" };
  const scope = freezeScope(doc, { roots: ["g"], actions: [] }, ids);
  assert.throws(
    () => freezeScope(doc, { roots: ["g"], actions: [], columns: { work: ["amount"] } }, ids),
    /必需/,
  );
  const shared = loadSnapshot(projectShare(doc, scope, ids));
  assert.deepEqual(Object.keys(shared.datasets.work!.rows), ["public"]);
  assert.deepEqual(shared.datasets.work!.rows.public!.values, {
    status: "active",
    amount: 21,
    owner: "小满",
    shown: true,
  });
  assert.doesNotMatch(JSON.stringify(shared), /保密目标|内部说明|阿拓|不公开/);
  const changed = planPatch(doc, {
    idempotencyKey: "new-binding",
    ops: [{ op: "updateNode", nodeId: "n", expectedVersion: 1, set: { detail: "{{row.notes}}" } }],
  }).snapshot;
  assert.throws(() => projectShare(changed, scope, ids), /授权/);
});

test("整份协作周报和单个章节都可外链读取，动作默认关闭，步骤、筛选和指标联动保留", () => {
  const doc = compileDoc(visualReport);
  const ids = { tasks: "tasks", checks: "checks", days: "days" };
  const scope = freezeScope(doc, { actions: [] }, ids);
  const shared = loadSnapshot(projectShare(doc, scope, ids));
  assert.equal(shared.nodes.review!.type, "Value");
  assert.deepEqual(shared.actions, {});
  assert.deepEqual(shared.formulas, {});
  assert.equal(shared.initial.metric, "indexed");
  assert.equal(shared.initial.step, "hit");
  assert.equal(shared.initial.question, "q2");
  const brief = loadSnapshot(
    projectShare(doc, freezeScope(doc, { roots: ["issue"], actions: [] }, ids), ids),
  );
  assert.deepEqual(Object.keys(brief.datasets), ["checks"]);
  assert.equal(shared.nodes.toTrace!.type, "Field");
  assert.equal(shared.nodes.toTrace!.props["set:step"], "hit");
  assert.equal(brief.nodes.toTrace!.type, "Section");
  assert.doesNotMatch(JSON.stringify(brief), /回放这次问答|查看验收趋势/);
  assert.equal(brief.datasets.checks!.rows.q2!.values.status, "待复验");
  assert.doesNotMatch(JSON.stringify(brief), /阿禾|修正扫描方向|12\/21/);
});
