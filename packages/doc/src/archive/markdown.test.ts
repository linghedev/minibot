/** 静态 Markdown 使用导出时的正文、公式和数据投影，不能带出未展示的字段或业务指令。 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { marked } from "marked";
import { compileDoc } from "#authoring/compile";
import { planPatch } from "#authoring/patch";
import { launchReport, profitReport, quotation, visualReport } from "#examples";
import { markdownDoc } from "./index.ts";

test("进度报告把同一份数据展开为指标、状态、连接和勾选任务，旧版导出保留原值", () => {
  const original = compileDoc(launchReport, "internal-doc");
  const { snapshot } = planPatch(original, {
    idempotencyKey: "check-20",
    ops: [
      {
        op: "updateRow",
        datasetId: "tests",
        rowId: "acceptance",
        expectedVersion: 1,
        set: { passed: 20 },
      },
      {
        op: "updateRow",
        datasetId: "tasks",
        rowId: "rotate",
        expectedVersion: 1,
        set: { status: "done" },
      },
    ],
  });
  const old = markdownDoc(original);
  const current = markdownDoc(snapshot);
  assert.match(old, /^# 知识库上线进度\n/);
  assert.match(old, /\*\*问答验收\*\* 19 \/ 20/);
  assert.match(old, /\| OCR 识别 \| 资料处理 \| 进行中 \|/);
  assert.match(old, /- 文档导入 → OCR 识别/);
  assert.match(old, /- \[ \] 修正 8 张旋转扫描件 · 阿拓 · 进行中/);
  assert.match(current, /\*\*问答验收\*\* 20 \/ 20/);
  assert.match(current, /- \[x\] 修正 8 张旋转扫描件 · 阿拓 · 已完成/);
  assert.match(current, /^## 开放团队试用$/m);
  assert.match(current, /通过后开放/);
  assert.doesNotMatch(
    current,
    /internal-doc|<MetricCard|<FlowGraph|\{\{calc\.|验收全部通过后|请在新宿主|核对实际可用性/,
  );
  assert.equal(markdownDoc(original), old);
});

test("图表按系列保留图例和单位，所有表格页使用文档所选列和最新值", () => {
  const report = markdownDoc(compileDoc(profitReport));
  assert.match(report, /利润（万） \| 收入（万）/);
  assert.match(report, /\| 12 月 \| 82 \| 159 \|/);
  assert.match(report, /\| 12 月 \| 159 \| 77 \| 82 \|/);
  const doc = compileDoc({
    title: "报价表",
    source:
      '<Table id="table" rows="offers" columns="name,price" labels="型号,报价" pageSize="10"/>',
    datasets: {
      offers: {
        rows: Object.fromEntries(
          Array.from({ length: 235 }, (_, i) => [
            "r" + i,
            { name: "型号" + i, price: i, secret: "内部成本" },
          ]),
        ),
      },
    },
  });
  const md = markdownDoc(doc);
  assert.equal(md.match(/^\| 型号\d+ \|/gm)?.length, 235);
  assert.match(md, /\| 型号234 \| 234 \|/);
  assert.doesNotMatch(md, /内部成本|secret/);
  doc.datasets.offers!.window = 1;
  assert.throws(() => markdownDoc(doc), /加载完整数据/);
});

test("筛选、分组、排序和条件显示沿用默认视图，标签页和插槽展开，代码组件只保留后备文字", () => {
  const doc = compileDoc({
    title: "经营数据",
    source:
      '<Tabs id="tabs"><Section title="汇总"><Table id="t" rows="r" filter:region="view.region" group="month" field="price" sort="price" descending="true"/></Section>' +
      '<Section title="参考"><Extra><Value label="备注" value="插槽内容"/></Extra></Section></Tabs>' +
      '<Section visible="false" title="不应导出">内部说明</Section>',
    initial: { region: "南" },
    components: {
      Extra: {
        version: "1.0.0",
        description: "参考",
        code: '()=>{throw Error("不要执行")}',
        slots: ["default"],
        fallback: "后备内容",
      },
    },
    datasets: {
      r: {
        rows: {
          a: { month: "二月", region: "南", price: 8 },
          b: { month: "一月", region: "南", price: 10 },
          c: { month: "三月", region: "北", price: 9 },
          d: { month: "一月", region: "南", price: 5 },
        },
      },
    },
  });
  const md = markdownDoc(doc);
  assert.match(md, /## 汇总[\s\S]*\| 一月 \| 15 \|\n\| 二月 \| 8 \|/);
  assert.match(md, /## 参考[\s\S]*后备内容[\s\S]*插槽内容/);
  assert.doesNotMatch(md, /三月|内部说明|不要执行|不应导出/);
});

test("正文的代码和表格保留 Markdown，插值和表单内容不能改写结构", () => {
  const quote = markdownDoc(compileDoc(quotation));
  assert.match(quote, /\| 显示器 \| 12 \| 27 英寸 \|/);
  assert.match(quote, /供应商（必填）/);
  assert.doesNotMatch(quote, /登记采购报价|<Form/);
  const doc = compileDoc({
    title: "文本",
    source:
      "普通 **{{view.n}}** 和 `{{view.n}}`，还有 ``{{view.n}}``\n\n```ts\n{{view.n}}\n```\n" +
      "[原文](https://example.org/{{view.n}})\n" +
      '<Repeat id="rep" rows="list">编号 {{row.n}}</Repeat>' +
      '<Table id="table" rows="list" columns="n,memo"/>',
    initial: { n: 4 },
    datasets: {
      list: { rows: { entry: { n: 7, memo: "甲|乙\n[点击](https://example.com) <b>丙</b>" } } },
    },
  });
  const output = markdownDoc(doc);
  assert.match(output, /普通 \*\*4\*\* 和 `\{\{view.n\}\}`，还有 ``\{\{view.n\}\}``/);
  assert.ok(output.includes("[原文](https://example.org/{{view.n}})"));
  assert.match(output, /```ts\n\{\{view.n\}\}\n```/);
  assert.match(output, /编号 7/);
  assert.match(output, /甲\\\|乙<br>/);
  const html = marked.parse(output, { async: false });
  assert.equal(html.match(/<td>/g)?.length, 2);
  assert.equal(html.match(/<a /g)?.length, 1);
  assert.doesNotMatch(html, /<b>/);
});

test("周报导出保留所有验收题、节点实际进度、时序说明和指标单位", () => {
  const md = markdownDoc(compileDoc(visualReport));
  assert.match(md, /OCR 识别 \| 解析 \| 进行中 \| 24 \/ 32 张扫描件 \| 阿拓/);
  assert.match(md, /未命中 · 82 ms · 阻塞/);
  assert.match(md, /还差一页，就能答对最后一题/);
  assert.match(md, /设备报修手册/);
  assert.match(md, /试用反馈收集到哪里/);
  assert.match(md, /可检索资料（份） \| 验收通过（项） \| 扫描识别（张）/);
  assert.doesNotMatch(md, /回放这次问答|view\.page|{{|<FlowGraph/);
});
