/**
 * 用一份可交互的上线简报演示不同读法。数据只是示例，
 * 统计、任务选择与页面跳转使用正式的文档声明，宿主无需识别特定节点。
 */
import type { DocInput } from "#schema/index";

const checks: [string, string, string, number][] = [
  ["差旅报销要交哪些材料？", "行程单、发票和出差审批记录。", "差旅报销指南", 3],
  [
    "办公设备坏了，先联系谁？",
    "还没找到能确认联系人的原文。手册第 7 页横着扫描，阿拓正在校正方向，之后交给小蓝复验。",
    "设备报修手册",
    7,
  ],
  ["会议室怎么预约？", "在团队日历里选择会议室和时间，并添加参会人。", "办公指南", 5],
  ["试用设备何时归还？", "试用结束后，向资产管理员交回设备及配件。", "设备借用登记", 3],
  ["新同事从哪里领门禁卡？", "到前台登记后领取，核对卡号和使用区域。", "入职指南", 2],
  ["产品截图存在哪里？", "在项目资料库的“交付素材”目录，按版本号查找。", "产品协作手册", 4],
  ["周报交给谁汇总？", "团队成员提交本周进展，由小满汇总项目周报。", "团队协作约定", 1],
  ["怎样申请测试账号？", "在测试环境登记表填写项目、用途和使用期限。", "测试手册", 8],
  ["如何找到最新的报价单？", "在采购资料库里按供应商筛选，查看最新已确认版本。", "采购指南", 4],
  ["打印机没有纸怎么办？", "到耗材柜领取相应规格的纸，在领用表记录数量。", "办公指南", 8],
  ["谁负责发布更新日志？", "当次发布负责人核对改动后，将更新日志归入项目资料库。", "发布流程", 6],
  ["访客怎么登记？", "接待人提前向前台登记姓名与到访时间。", "访客指南", 2],
  ["设计评审前要准备什么？", "准备交互原型、关键状态和需要讨论的问题。", "设计协作手册", 6],
  ["验收记录保存在哪里？", "在项目资料库的“质量验收”目录中，按版本号归档。", "测试手册", 11],
  ["如何查阅旧版规范？", "打开对应规范的历史记录，按更新时间定位。", "文档协作指南", 4],
  ["借走转接头要登记吗？", "需要记录编号、借用人和预计归还日期。", "设备借用登记", 1],
  ["谁整理每周例会纪要？", "本周轮值成员记录结论、负责人和截止日期。", "团队协作约定", 2],
  ["项目结束后如何归档？", "项目负责人整理最终交付物、验收记录和复盘。", "产品协作手册", 9],
  ["资料有错误时向谁反馈？", "在资料对应的团队对话中告知原维护人。", "文档协作指南", 7],
  ["试用反馈收集到哪里？", "统一写入知识库试用反馈表，引用出现问题的原文页。", "团队试用计划", 2],
];

const architecture = `<Section id="architecture" title="架构进度" variant="contents">
## 资料怎样变成一条回答？

已有 **{{calc.indexed}} 份**资料可检索。{{if(calc.ready,"全部验收通过，可以开放团队试用。","还有 8 张扫描件需要转正，影响 1 项验收。")}}
<FlowGraph id="pipeline" title="知识库架构" bind:status="tasks" bind:select="view.task">
 <Node id="source" kind="files" group="资料" label="团队资料库" taskId="import" value="{{row.amount}}" unit="份原始文件" owner="{{row.owner}}" detail="{{row.note}}"/>
 <Node id="extract" kind="parse" group="解析" label="正文提取" taskId="text" value="{{row.amount}}" unit="份文档" owner="{{row.owner}}" detail="{{row.note}}"/>
 <Node id="ocr" group="解析" label="OCR 识别" taskId="rotate" value="{{row.amount}}" max="32" unit="张扫描件" owner="{{row.owner}}" detail="{{row.note}}"/>
 <Node id="search" kind="index" group="检索" label="全文索引" taskId="index" value="{{row.amount}}" unit="份可检索" owner="{{row.owner}}" detail="{{row.note}}"/>
 <Node id="assistant" kind="app" group="应用" label="问答助手" taskId="answers" owner="{{row.owner}}" detail="已接入检索 API"/>
 <Node id="quality" group="应用" label="引用验收" taskId="verify" value="{{calc.passed}}" max="20" unit="项通过" owner="{{row.owner}}" detail="{{row.note}}"/>
 <Edge from="source" to="extract"/><Edge from="source" to="ocr"/>
 <Edge from="extract" to="search"/><Edge from="ocr" to="search"/>
 <Edge from="search" to="assistant"/><Edge from="search" to="quality"/>
</FlowGraph>
<Field id="toProof" type="button" bind:value="view.page" default="brief" set:question="q2" label="查看第 2 项验收的原文依据"/>
<TaskList id="todos" title="任务清单" rows="tasks" select="view.task"/>
</Section>`;

const sequence = `<Section id="trace" title="调用回放" variant="contents">
## 一次问答的调用过程

第 2 题 · 办公设备坏了，先联系谁？
<FlowGraph id="request" kind="sequence" title='{{if(calc.ready,"已核对引用 · 154 ms","缺少原文依据 · 128 ms")}}' bind:step="view.step">
  <Node id="asker" label="提问者" tone="blue"/>
  <Node id="helper" label="问答助手" tone="violet"/>
  <Node id="api" label="检索 API" tone="teal"/>
  <Node id="catalog" label="全文索引" tone="orange"/>
  <Edge id="ask" from="asker" to="helper" label="提出问题" time="0 ms" detail="小蓝用第 2 道验收题检查报修流程，回答需要附上原始资料和对应页码。"/>
  <Edge id="query" from="helper" to="api" label="请求检索" time="18 ms" detail="问答助手提取“办公设备”“报修”“第一联系人”，请求检索服务查找原文。"/>
  <Edge id="searchText" from="api" to="catalog" label="查找原文" time="35 ms" detail="检索服务在 {{calc.indexed}} 份资料中查找对应条款，并核对页码。"/>
  <Edge id="hit" from="catalog" to="api" kind="return" label='{{if(calc.ready,"命中第 7 页","未命中")}}' status='{{if(calc.ready,"done","blocked")}}' time="{{if(calc.ready,86,82)}} ms" detail='{{if(calc.ready,"8 张扫描件转正后重新入库，索引已能定位《设备报修手册》第 7 页。","《设备报修手册》第 7 页扫描方向有误，还没写进索引。检索服务找不到证明联系人身份的原文。")}}'/>
  <Edge id="citation" from="api" to="helper" kind="return" label='{{if(calc.ready,"返回引用","返回空结果")}}' status='{{if(calc.ready,"done","blocked")}}' time="{{if(calc.ready,101,93)}} ms" detail='{{if(calc.ready,"问答助手核对了引用页码。","检索服务返回空结果，其他章节没有给出第一联系人。")}}'/>
  <Edge id="reply" from="helper" to="asker" kind="return" label='{{if(calc.ready,"回答问题","标记待复核")}}' status='{{if(calc.ready,"done","active")}}' time="{{if(calc.ready,154,128)}} ms" detail='{{if(calc.ready,"先联系行政值班员登记。依据为《设备报修手册》第 7 页。","待补入 8 张扫描件后，小蓝会重新核对联系人和页码。")}}'/>
</FlowGraph>
<Field id="toPeople" type="button" label="查看成员分工" bind:value="view.page" default="team"/>
</Section>`;

const team = `<Section id="team" title="Bot 协作" variant="contents">
## 三位成员，一份交付

阿禾负责整理，阿拓负责识别，小蓝核对引用。小满汇总三人的进度，持续维护这份简报。
<FlowGraph id="handoff" kind="team" bind:status="tasks" bind:select="view.task">
 <Node id="he" kind="round" taskId="text" label="阿禾" description="资料整理" detail="{{row.note}}" value="{{row.amount}}" max="1216" tone="violet"/>
 <Node id="tuo" kind="square" taskId="rotate" label="阿拓" description="扫描识别" detail="{{row.note}}" value="{{row.amount}}" max="32" tone="blue"/>
 <Node id="lan" taskId="verify" label="小蓝" description="核对引用" detail="{{row.note}}" value="{{calc.passed}}" max="20" tone="orange"/>
 <Node id="man" kind="lead" label="小满" description="汇总进度" detail="收到进展后，小满只改动相关的任务和验收记录。"/>
 <Node id="delivery" kind="document" label="上线简报" value="{{calc.passed}}" max="20" status='{{if(calc.ready,"done","active")}}'/>
 <Edge from="he" to="man"/><Edge from="tuo" to="man"/><Edge from="lan" to="man"/><Edge from="man" to="delivery"/>
</FlowGraph>
<Value variant="segments" label="引用验收" value="{{calc.passed}}" max="20" unit="项"/>
<Field id="toBrief" type="button" label="阅读小满的上线简报" bind:value="view.page" default="brief"/>
</Section>`;

const brief = `<Section id="brief" title="上线简报" variant="contents">
<Section id="issue" variant="brief" title="知识库上线简报" kicker="第 07 期 · 小满执笔" tone='{{if(calc.ready,"positive","warning")}}'
 headline='{{if(calc.ready,"最后一题，找到了**原文。**","还差**一页，**就能答对最后一题。")}}'
 description='{{if(calc.ready,"阿拓补齐了最后 8 张扫描件。1,248 份资料全部可检索，小蓝逐一核对了 20 条回答的引用。","1,240 份资料已经可以检索。余下 8 张扫描件里，有一页写着设备报修时该找谁。")}}'>
  <Repeat id="proof" variant="checks" title="逐题核对引用" rows="checks" bind:select="view.question" sort="number">
    {{row.answer}}

    《{{row.source}}》第 {{row.page}} 页
    <Field id="toTrace" type="button" visible="row.number == 2" label="回放这次问答" bind:value="view.page" default="trace" set:step="hit"/>
    <Field id="toTrends" type="button" visible="row.number != 2" label="查看验收趋势" bind:value="view.page" default="board" set:metric="passed"/>
  </Repeat>
  **小满建议**　{{if(calc.ready,"可以开放团队试用，收集第一批反馈。","等最后一条引用核对通过，再开放团队试用。")}}
  <Action id="review" request="verify" label="请小蓝复验第 2 题"/>
</Section>
</Section>`;

const board = `<Section id="board" title="数据看板" variant="contents">
## 最近七天的进度

12 月 21 日至 27 日，新增 **{{calc.indexed - 180}} 份**可检索资料。选择日期可查看当日明细。
<Chart id="trend" variant="dashboard" rows="days" kind="area" x="day" y="indexed,passed,images" labels="可检索资料,验收通过,扫描识别" units="份,项,张" targets="1248,20,32" baseline="180,2,0" sort="day" bind:series="view.metric" bind:select="view.day"/>
<Repeat id="byDay" rows="days" visible="view.day" filter:day="view.day">
  <Section id="indexedDay" visible='view.metric == "indexed"' title="{{row.day}} 的入库进度" level="3">
    **{{row.indexed - row.images}} 份**正文和 **{{row.images}} 张**扫描件已写入索引，问答验收通过 **{{row.passed}} / 20** 项。
  </Section>
  <Section id="passedDay" visible='view.metric == "passed"' title="{{row.day}} 的验收进度" level="3">
    <Value variant="segments" label="已通过" value="{{row.passed}}" max="20" unit="项" hint="还有 {{20 - row.passed}} 项待核对"/>
    <Field id="openCase" type="button" label="查看第 2 项验收" bind:value="view.page" default="brief" set:question="q2"/>
  </Section>
  <Section id="imagesDay" visible='view.metric == "images"' title="{{row.day}} 的扫描进度" level="3">
    <Value variant="segments" label="已识别" value="{{row.images}}" max="32" unit="张" hint="还有 {{32 - row.images}} 张待识别" tone="brand"/>
    <Field id="openOcr" type="button" label="查看 OCR 任务" bind:value="view.page" default="architecture" set:task="rotate"/>
  </Section>
</Repeat>
<Table id="dates" rows="days" columns="day,indexed,passed,images" labels="日期,可检索资料（份）,通过（项）,识别（张）" bind:select="view.day" selectBy="day" sort="day"/>
<Field id="toSystem" type="button" label="查看数据如何写入文档" bind:value="view.page" default="system"/>
</Section>`;

// 两条路径使用相同的坐标，切换时保留浏览器、服务端和存储的位置。
function topology(submit: boolean) {
  const key = submit ? "submit" : "write";
  return `<Section id="${key}" title="${submit ? "成员提交" : "Bot 写入"}" variant="contents">
<FlowGraph id="${key}Graph" kind="topology" direction="TB" bind:select="view.component">
 <Node id="${key}Bot" taskId="bot" x="30" y="38" tone="violet" label="Runner" detail="${submit ? "执行请求" : "doc 工具"}" description="${submit ? "收到受理的请求后执行任务，结果通过回执写回。" : "小满通过 patch 指定数据集、记录 ID 和期望版本。"}"/>
 <Node id="${key}Web" taskId="web" x="402" y="38" tone="blue" label="浏览器" detail="${submit ? "成员提交请求" : "文档阅读器"}" description="${submit ? "成员在原文档提交已声明的业务动作，阅读器展示回执。" : "按已读版本拉取变更，保留读者选中的任务。"}"/>
 <Node id="${key}Check" taskId="check" x="30" y="208" tone="teal" group="Server" label="${submit ? "任务派发" : "核对版本"}" detail="${submit ? "条件与权限" : "记录版本"}" description="${submit ? "满足条件才派发给负责的 Bot。" : "发生冲突时，Bot 可重读变动的记录再决定如何修改。"}"/>
 <Node id="${key}Save" taskId="save" x="216" y="208" group="Server" label="${submit ? "受理请求" : "保存变更"}" detail="幂等与事务" description="同一个请求重试时，由幂等键避免重复执行。"/>
 <Node id="${key}Push" taskId="push" x="402" y="208" group="Server" label="${submit ? "校验输入" : "通知读者"}" detail="${submit ? "动作与参数" : "WebSocket"}" description="${submit ? "只接受已声明的动作和输入。" : "提交成功后，推送文档 ID 和新序号。"}"/>
 <Node id="${key}Db" taskId="db" x="216" y="366" tone="orange" label="PostgreSQL" detail="${submit ? "请求与回执" : "文档与版本"}" description="只有 Server 连接数据库。团队保留文档，删除 Bot 不会删除成果。"/>
 ${
   submit
     ? `<Edge from="submitWeb" to="submitPush" label="提交动作"/>
 <Edge from="submitPush" to="submitSave" label="校验"/>
 <Edge from="submitSave" to="submitCheck" label="受理"/>
 <Edge from="submitCheck" to="submitBot" label="派发任务"/>`
     : `<Edge from="writeBot" to="writeCheck" label="patch"/>
 <Edge from="writeCheck" to="writeSave" label="通过"/>
 <Edge from="writeSave" to="writePush" label="提交"/>
 <Edge from="writePush" to="writeWeb" label="doc.changed"/>`
 }
 <Edge from="${key}Save" to="${key}Db" label="持久化"/>
</FlowGraph>
</Section>`;
}

/** 六种读法共用同一份交付物。可用 doc 工具按记录 ID 更新，读者的选择仅保留在自己的阅读器。 */
export const visualReport: DocInput = {
  title: "知识库上线 · 协作周报",
  summary: "小满汇总资料入库、扫描识别和问答验收的进展。",
  source: `<Tabs id="pages" variant="gallery" bind:value="view.page">
 ${architecture}
 ${sequence}
 ${team}
 ${brief}
 ${board}
 <Section id="system" variant="contents" title="技术架构">
## 一份文档，两个方向

Bot 更新数据，成员提交动作。选择一个节点可以查看它在当前路径中的职责。
 <Tabs id="paths" variant="pills" bind:value="view.path">
 ${topology(false)}
 ${topology(true)}
 </Tabs>
 </Section>
</Tabs>`,
  initial: {
    page: "architecture",
    task: "rotate",
    step: "hit",
    question: "q2",
    metric: "indexed",
    day: "12/27",
    path: "write",
    component: "save",
  },
  datasets: {
    tasks: {
      rows: {
        import: {
          title: "清点原始资料",
          owner: "阿禾",
          status: "done",
          amount: 1248,
          note: "已核对 1,216 份原生文档和 32 张扫描件，重复文件已剔除。",
        },
        text: {
          title: "提取正文和页码",
          owner: "阿禾",
          status: "done",
          amount: 1216,
          note: "原生文档已经分段，检索结果可以跳回原文所在页。",
        },
        rotate: {
          title: "修正扫描方向",
          owner: "阿拓",
          status: "active",
          amount: 24,
          note: "有 8 张扫描件横放，阿拓正在校正方向。设备报修的联系人就在其中一页。",
        },
        index: {
          title: "更新全文索引",
          owner: "阿拓",
          status: "active",
          amount: 1240,
          note: "已写入所有可识别的正文，余下 8 张识别完成后再写入。",
        },
        answers: {
          title: "检查答案来源",
          owner: "小蓝",
          status: "done",
          amount: 1,
          note: "每个回答都带有原文和页码。",
        },
        verify: {
          title: "核对设备报修流程",
          owner: "小蓝",
          status: "active",
          amount: 19,
          note: "第 2 项缺少原文依据，补完索引后再复验。",
        },
      },
    },
    checks: {
      rows: Object.fromEntries(
        checks.map(([title, answer, source, page], i) => [
          "q" + (i + 1),
          { title, answer, source, page, number: i + 1, status: i === 1 ? "待复验" : "done" },
        ]),
      ),
    },
    days: {
      rows: {
        d1: { day: "12/21", indexed: 322, passed: 4, images: 0 },
        d2: { day: "12/22", indexed: 469, passed: 7, images: 4 },
        d3: { day: "12/23", indexed: 748, passed: 12, images: 10 },
        d4: { day: "12/24", indexed: 780, passed: 13, images: 14 },
        d5: { day: "12/25", indexed: 975, passed: 15, images: 18 },
        d6: { day: "12/26", indexed: 1216, passed: 18, images: 22 },
        d7: { day: "12/27", indexed: 1240, passed: 19, images: 24 },
      },
    },
  },
  formulas: {
    passed: 'count(checks.status,"done")',
    ready: "calc.passed == count(checks._id)",
    indexed: 'lookup(tasks._id,"index",tasks.amount)',
  },
  actions: {
    verify: {
      label: "请小蓝复验第 2 题",
      once: "document",
      intent:
        "请确认横放的扫描件已经转正并补入全文索引，再核对《设备报修手册》第 7 页。按实际结果更新验收题、对应任务和当天指标。",
      confirm: "请小蓝核对原文，并把复验结果写回这份简报。",
    },
  },
};
