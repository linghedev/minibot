/**
 * 可直接编译的写作样例。独立宿主和产品设计页共用，正式资料库不会自动创建演示数据。
 */
import type { DocInput } from "#schema/index";

/** 同一条任务记录驱动状态图、筛选清单与计数。 */
export const launchReport: DocInput = {
  title: "知识库上线进度",
  summary: "小满汇总识别、索引和问答验证。验收通过后开放团队试用。",
  source: `<Section id="summary" title="交付概览">
最后一批扫描件还剩 **{{calc.remaining}} 张** 需要纠正方向。检索服务已就绪，完成复验后即可开放试用。
<Grid id="numbers" columns="3">
  <MetricCard id="completed" label="完成任务" value="{{calc.done}} / {{calc.total}}" hint="识别与检索" />
  <MetricCard id="pending" label="待处理扫描件" value="{{calc.remaining}}" unit="张" hint="阿拓负责" />
  <MetricCard id="checks" label="问答验收" value="{{calc.passed}} / 20" hint="小蓝负责" />
</Grid>
</Section>
<Section id="delivery" title="系统架构" description="选择一个环节，查看对应任务。">
<FlowGraph id="pipeline" bind:status="tasks" bind:select="view.selected">
  <Node id="scan" label="文档导入" taskId="import" group="资料处理"/>
  <Node id="ocr" label="OCR 识别" taskId="rotate" group="资料处理"/>
  <Node id="chunk" label="分段与索引" taskId="index" group="检索服务"/>
  <Node id="api" label="检索 API" taskId="search" group="检索服务"/>
  <Node id="qa" label="问答验收" taskId="verify" group="团队试用"/>
  <Node id="open" label="开放使用" taskId="publish" group="团队试用"/>
  <Edge from="scan" to="ocr"/><Edge from="ocr" to="chunk"/><Edge from="chunk" to="api"/>
  <Edge from="api" to="qa"/><Edge from="qa" to="open"/>
</FlowGraph>
</Section>
<Section id="progress" title="任务清单">
 <Field id="owner" label="负责人" type="select" rows="tasks" column="owner" bind:value="view.owner"/>
 <TaskList id="todos" rows="tasks" owner="view.owner" select="view.selected"/>
</Section>
<Approval id="release" title="开放团队试用" hint="问答验收达到 20 / 20 后，由小满向团队开放知识库。" request="release" />`,
  datasets: {
    tasks: {
      rows: {
        import: { title: "导入并整理扫描件", owner: "阿禾", status: "done", remaining: 0 },
        rotate: { title: "修正 8 张旋转扫描件", owner: "阿拓", status: "active", remaining: 8 },
        index: { title: "为新文档补建索引", owner: "阿拓", status: "todo", remaining: 0 },
        search: { title: "接通检索 API", owner: "阿禾", status: "done", remaining: 0 },
        verify: { title: "验证最后一条问答", owner: "小蓝", status: "active", remaining: 0 },
        publish: { title: "开放团队使用", owner: "小满", status: "todo", remaining: 0 },
      },
    },
    tests: { rows: { acceptance: { passed: 19 } } },
  },
  formulas: {
    done: 'count(tasks.status,"done")',
    total: "count(tasks._id)",
    remaining: "sum(tasks.remaining)",
    passed: "sum(tests.passed)",
  },
  actions: {
    release: {
      label: "通过后开放",
      once: "document",
      intent: "确认二十条验收都通过后，向团队开放当前知识库，并核对实际可用性。",
      when: "calc.passed == 20",
      confirm: "验收全部通过后，将向团队开放知识库。",
      feedback: {
        waiting: "已受理，等待最后一项验收",
        running: "正在开放试用",
        succeeded: "已向团队开放试用",
      },
    },
  },
};

/** 交互选择月份只影响明细，折线和累计金额保持全期口径。 */
export const profitReport: DocInput = {
  title: "经营月报",
  summary: "按业务月汇总已确认的收入与成本，单位为万元。",
  source: `<Grid columns="3">
 <MetricCard label="累计收入" value="{{sum(ledger.income)}}" unit="万"/>
 <MetricCard label="累计利润" value="{{calc.profit}}" unit="万"/>
 <MetricCard label="利润率" value="{{round(calc.profit/sum(ledger.income)*100,1)}}" unit="%"/>
</Grid>
<Chart id="trend" title="利润走势" rows="ledger" x="month" y="profit,income" labels="利润,收入" kind="line" bind:select="view.month" unit="万"/>
<Section title="收支明细">
 <Field id="month" label="月份" type="select" rows="ledger" column="month" bind:value="view.month"/>
 <Table id="detail" rows="ledger" columns="month,income,cost,profit" labels="月份,收入,成本,利润" filter:month="view.month"/>
 <Action id="check" request="review" param:month="view.month"/>
</Section>`,
  datasets: {
    ledger: {
      rows: Object.fromEntries(
        [22, 32, 27, 36, 44, 40, 49, 59, 55, 64, 76, 82].map((profit, index) => {
          const income = profit + 55 + index * 2;
          return [
            "m" + (index + 1),
            { month: index + 1 + " 月", income, cost: income - profit, profit },
          ];
        }),
      ),
    },
  },
  formulas: { profit: "sum(ledger.income)-sum(ledger.cost)" },
  actions: {
    review: {
      label: "请财务复核",
      intent: "复核读者所选月份的收支，无选择时复核全年，回报发现的差异。",
      inputs: { month: { type: "text" } },
    },
  },
};

/** 对外分享时只有显式开放的表单可提交，历史报价不放进文档正文。 */
export const quotation: DocInput = {
  title: "设备采购询价单",
  summary: "请按含税总价报价。提交后可在原处查看处理结果。",
  source: `## 采购清单
| 设备 | 数量 | 要求 |
| --- | ---: | --- |
| 显示器 | 12 | 27 英寸 |
| 扩展坞 | 12 | USB-C |
<Form id="quote" request="offer" title="提交报价">
<Grid columns="2"><Field id="vendor" name="vendor"/><Field id="amount" name="amount"/></Grid>
<Field id="date" name="delivery"/><Field id="note" name="note"/>
</Form>`,
  actions: {
    offer: {
      label: "确认提交",
      intent: "登记采购报价。仅向本次提交人确认是否收件，不披露其他报价。",
      inputs: {
        vendor: { label: "供应商", type: "text", required: true, max: 100 },
        amount: { label: "含税总价（元）", type: "number", min: 1, required: true },
        delivery: { label: "预计交货日期", type: "date", required: true },
        note: { label: "备注", type: "textarea", max: 500 },
      },
    },
  },
};

/** 架构、时序、协作、验收、趋势和数据流各有一个可单独使用的章节。 */
export { visualReport } from "./visual-report.ts";
