/**
 * 设计稿和离线演示用同一组写作样例。模拟验收时只更新有关任务和一条验收记录，
 * 截止报告用单独的快照，切换页面后不保留模拟提交。
 */
import {
  compileDoc,
  applyDelta,
  diffDocs,
  reversion,
  type DocSnapshot,
  type Operation,
  planPatch,
  type Change,
  type DocInput,
  type DocIntent,
  type Receipt,
} from "@minibot/doc";
import { launchReport, profitReport, quotation, visualReport } from "@minibot/doc/examples";
import type { DocPage, DocSummary, DocRevision, RevisionInfo } from "@minibot/protocol/api";
import { useEffect, useState } from "react";
import { useParams, useSearchParams } from "react-router";
import { NotFound } from "#components/layout/layout.tsx";
import { DocPlaceholder, DocumentView } from "#views/docs/reader.tsx";
import { Share } from "#views/docs/share.tsx";
import { useHistoryPanel } from "#lib/docs/history.ts";
import { HistoryView } from "#views/docs/history.tsx";
import { useNow } from "#lib/use-now.ts";

const margin: DocInput = {
  ...profitReport,
  source: profitReport.source + '\n<ProfitPeak id="peak" rows="ledger" on:choose="view.month"/>',
  components: {
    ProfitPeak: {
      version: "1.0.0",
      description: "选择利润最高的月份",
      columns: ["month", "profit"],
      events: ["choose"],
      fallback: "可在图表中选择月份查看收支。",
      code: '({rows})=>{const best=rows.reduce((a,b)=>a.profit>b.profit?a:b);return [{type:"title",text:"单月最高利润"},{type:"value",text:best.profit+" 万元",tone:"positive"},{type:"button",text:"查看 "+best.month+" 明细",event:"choose",value:best.month}]}',
    },
  },
};
const examples: Record<
  string,
  { draft: DocInput; botId: string; botName: string; minutes: number }
> = {
  visuals: { draft: visualReport, botId: "bot-host-35", botName: "小满", minutes: 1 },
  launch: { draft: launchReport, botId: "bot-host-35", botName: "团队助手", minutes: 2 },
  profit: { draft: margin, botId: "bot-fin-30", botName: "财务助手", minutes: 38 },
  quotation: { draft: quotation, botId: "bot-fin-30", botName: "财务助手", minutes: 1500 },
};

/** 演示数据只在设计稿的资料库可见。 */
export function designDocs(now: number): DocSummary[] {
  return Object.entries(examples).map(([id, { draft, botId, botName, minutes }]) => {
    const at = now - minutes * 60000;
    return {
      id,
      title: draft.title,
      summary: draft.summary ?? "",
      seq: 1,
      botId,
      botName,
      maintainer: botId,
      updatedAt: at,
      deliveredAt: at,
      trashedAt: null,
    };
  });
}

type Version = DocRevision & RevisionInfo;
type Page = DocPage & { batch?: Change[]; versions: Version[] };

function record(page: Page, snapshot: DocSnapshot, author: string, createdAt = Date.now()): Page {
  const { seq } = snapshot;
  const version = {
    snapshot,
    author,
    seq,
    createdAt,
    disabled: [],
    inverse: diffDocs(snapshot, page.snapshot),
  };
  return {
    ...page,
    snapshot,
    versions: [version, ...page.versions],
    batch: [{ seq, delta: diffDocs(page.snapshot, snapshot) }],
    info: {
      ...page.info,
      seq,
      updatedAt: createdAt,
      title: snapshot.title,
      summary: snapshot.summary,
    },
  };
}

function initialPage(info: DocSummary) {
  const snap = compileDoc(examples[info.id]!.draft, info.id);
  const first = structuredClone(snap);
  if (info.id === "launch") {
    const rows = first.datasets.tasks!.rows;
    rows.search!.values.status = "active";
    rows.verify!.values.status = "todo";
    rows.rotate!.values.status = "todo";
    rows.rotate!.values.remaining = 24;
    rows.rotate!.values.title = "修正 24 张旋转扫描件";
    first.nodes[first.nodes.summary!.slots.default![0]!]!.props.text =
      "正在接通检索 API，最后一批扫描件需要纠正方向。";
  } else if (info.id === "profit") {
    first.datasets.ledger!.rows.m12!.values.income = 0;
    first.datasets.ledger!.rows.m12!.values.profit = 0;
    first.datasets.ledger!.rows.m12!.values.cost = 0;
  } else if (info.id === "visuals") {
    first.datasets.tasks!.rows.verify!.values.status = "todo";
    first.datasets.tasks!.rows.verify!.values.note = "等待小蓝开始核对设备报修条款。";
  } else first.nodes.quote!.props.title = "供应商填写";
  const start = info.updatedAt - 86400000;
  let page: Page = {
    info: { ...info, updatedAt: start, seq: 1 },
    snapshot: first,
    receipts: [],
    disabled: [],
    versions: [
      {
        seq: 1,
        author: info.botName,
        createdAt: start,
        published: true,
        note: "首次交付",
        snapshot: first,
        disabled: [],
      },
    ],
  };
  function commit(author: string, minutes: number, ops: Operation[]) {
    const { snapshot } = planPatch(page.snapshot, {
      idempotencyKey: author,
      expectedSeq: page.snapshot.seq,
      ops,
    });
    page = record(page, snapshot, author, info.updatedAt - minutes * 60000);
  }
  if (info.id === "launch") {
    const intro = snap.nodes.summary!.slots.default![0]!;
    commit("阿禾", 180, [
      {
        op: "updateRow",
        datasetId: "tasks",
        rowId: "search",
        expectedVersion: 1,
        set: { status: "done" },
      },
    ]);
    commit("小蓝", 100, [
      {
        op: "updateRow",
        datasetId: "tasks",
        rowId: "verify",
        expectedVersion: 1,
        set: { status: "active" },
      },
    ]);
    commit("阿拓", 0, [
      {
        op: "updateRow",
        datasetId: "tasks",
        rowId: "rotate",
        expectedVersion: 1,
        set: { title: "修正 8 张旋转扫描件", status: "active", remaining: 8 },
      },
      {
        op: "updateNode",
        nodeId: intro,
        expectedVersion: 1,
        set: { text: snap.nodes[intro]!.props.text! },
      },
    ]);
  } else if (info.id === "profit") {
    commit("财务助手", 0, [
      {
        op: "updateRow",
        datasetId: "ledger",
        rowId: "m12",
        expectedVersion: 1,
        set: snap.datasets.ledger!.rows.m12!.values,
      },
    ]);
  } else if (info.id === "visuals") {
    commit("小蓝", 0, [
      {
        op: "updateRow",
        datasetId: "tasks",
        rowId: "verify",
        expectedVersion: 1,
        set: snap.datasets.tasks!.rows.verify!.values,
      },
    ]);
  } else
    commit("采购助手", 0, [
      { op: "updateNode", nodeId: "quote", expectedVersion: 1, set: { title: "提交报价" } },
    ]);
  return page;
}

function finishReview(page: Page) {
  const { snapshot } = page;
  function update(
    datasetId: string,
    rowId: string,
    set: Record<string, string | number>,
  ): Operation {
    return {
      op: "updateRow",
      datasetId,
      rowId,
      expectedVersion: snapshot.datasets[datasetId]!.rows[rowId]!.version,
      set,
    };
  }
  const result = planPatch(snapshot, {
    expectedSeq: snapshot.seq,
    idempotencyKey: "reviewed",
    ops: [
      update("tasks", "rotate", {
        status: "done",
        amount: 32,
        note: "最后 8 张扫描件已转正，页码已经复核。",
      }),
      update("tasks", "index", {
        status: "done",
        amount: 1248,
        note: "全部资料均已写入全文索引。",
      }),
      update("tasks", "verify", {
        status: "done",
        amount: 20,
        note: "小蓝已核对第 7 页的原文和联系人。",
      }),
      update("checks", "q2", {
        status: "done",
        answer: "先联系行政值班员登记，再由行政安排维修。",
      }),
      update("days", "d7", { indexed: 1248, passed: 20, images: 32 }),
    ],
  });
  return record(page, result.snapshot, "小满");
}

function finishChecks(page: Page) {
  const { snapshot } = page;
  if (snapshot.datasets.tests!.rows.acceptance!.values.passed === 20) return page;
  const intro = snapshot.nodes.summary!.slots.default![0]!;
  const changes = planPatch(snapshot, {
    expectedSeq: snapshot.seq,
    idempotencyKey: "opened",
    ops: [
      {
        op: "updateRow",
        datasetId: "tests",
        rowId: "acceptance",
        expectedVersion: snapshot.datasets.tests!.rows.acceptance!.version,
        set: { passed: 20 },
      },
      {
        op: "updateRow",
        datasetId: "tasks",
        rowId: "rotate",
        expectedVersion: snapshot.datasets.tasks!.rows.rotate!.version,
        set: { status: "done", remaining: 0 },
      },
      ...["index", "verify", "publish"].map((rowId) => ({
        op: "updateRow" as const,
        datasetId: "tasks",
        rowId,
        expectedVersion: snapshot.datasets.tasks!.rows[rowId]!.version,
        set: { status: "done" },
      })),
      {
        op: "updateNode",
        nodeId: intro,
        expectedVersion: snapshot.nodes[intro]!.version,
        set: {
          text: "最后一批扫描件已纠正方向，索引补建完成。**20 条问答全部通过**，团队现在可以试用了。",
        },
      },
    ],
  });
  return record(page, changes.snapshot, "小满");
}

function Example({
  info,
  seq,
  embedded = false,
}: {
  info: DocSummary;
  seq: number | undefined;
  embedded?: boolean;
}) {
  const [page, change] = useState(() => initialPage(info));
  const panel = useHistoryPanel();
  const [selected, select] = useState(seq ?? page.snapshot.seq);
  const display = seq
    ? {
        ...page,
        snapshot: page.versions.find((item) => item.seq === seq)!.snapshot,
        receipts: [],
        publication: {
          seq,
          summary: "首次交付",
          botName: info.botName,
          createdAt: page.versions.find((item) => item.seq === seq)!.createdAt,
        },
      }
    : page;
  function toggle(open: boolean) {
    if (open) select(seq ?? page.snapshot.seq);
    panel.toggle(open);
  }
  const pending = page.receipts.find(
    (receipt) => receipt.status === "waiting" || receipt.status === "running",
  );
  useEffect(() => {
    if (!pending) return;
    const timer = setTimeout(
      () => {
        change((prev) => {
          const opening = pending.status === "waiting";
          const next =
            info.id === "visuals" ? finishReview(prev) : opening ? finishChecks(prev) : prev;
          const receipt: Receipt = {
            ...pending,
            status: opening ? "running" : "succeeded",
            message: opening
              ? "验收已通过，正在开放试用"
              : info.id === "visuals"
                ? "复验通过，20 项引用均已核对"
                : info.id === "launch"
                  ? "已向团队开放试用"
                  : info.id === "profit"
                    ? "复核完成，收支记录一致"
                    : "报价已收件",
            updatedAt: new Date().toISOString(),
          };
          return {
            ...next,
            receipts: prev.receipts.map((item) => (item.id === receipt.id ? receipt : item)),
          };
        });
      },
      pending.status === "waiting" ? 4000 : 1600,
    );
    return () => clearTimeout(timer);
  }, [pending, info.id]);
  async function request(intent: DocIntent) {
    const waiting =
      intent.request === "release" &&
      page.snapshot.datasets.tests!.rows.acceptance!.values.passed !== 20;
    const receipt: Receipt = {
      id: intent.idempotencyKey,
      nodeId: intent.nodeId,
      rowId: intent.rowId,
      inputs: intent.inputs,
      submittedAt: new Date().toISOString(),
      mine: true,
      status: waiting ? "waiting" : "running",
      message: waiting ? "已受理，等待最后一项验收" : "正在处理",
      updatedAt: new Date().toISOString(),
    };
    change((prev) => ({ ...prev, receipts: [receipt, ...prev.receipts] }));
    return receipt;
  }
  return (
    <DocumentView
      page={display}
      embedded={embedded}
      seq={seq}
      history={{
        open: panel.open,
        toggle,
        content: (
          <HistoryView
            docId={info.id}
            items={page.versions}
            latest={page.snapshot.seq}
            selected={selected}
            revision={page.versions.find((item) => item.seq === selected)}
            onSelect={select}
            onReturn={() => panel.toggle(false)}
            onRetry={() => select(page.snapshot.seq)}
            onRestore={async (input) => {
              if (input.expectedSeq !== page.snapshot.seq)
                throw new Error("当前版本已更新，请重新核对");
              const restored = page.versions.find((item) => item.seq === input.seq)!.snapshot;
              const delta = reversion(
                page.snapshot,
                diffDocs(page.snapshot, restored, input.scope),
              );
              const next = record(page, applyDelta(page.snapshot, delta), "我");
              change(next);
              return next.snapshot.seq;
            }}
          />
        ),
      }}
      share={<Share doc={display.snapshot} seq={seq} />}
      onRequest={request}
    />
  );
}

/** 工作区内使用相同的示例数据和交互回执。 */
export function DesignWorkspaceDocument({ id, seq }: { id: string; seq: number | undefined }) {
  const info = designDocs(useNow(false)).find((item) => item.id === id);
  return info && (!seq || seq === 1) ? (
    <Example info={info} seq={seq} embedded />
  ) : (
    <NotFound what="文档" />
  );
}

/** 设计稿支持独立打开一份在线文档或首次报告。 */
export function DesignDoc() {
  const id = useParams().docId;
  const [params] = useSearchParams();
  const info = designDocs(useNow(false)).find((item) => item.id === id);
  const seq = params.has("seq") ? Number(params.get("seq")) : undefined;
  if (!info || (seq !== undefined && seq !== 1))
    return (
      <DocPlaceholder>
        <NotFound what="文档" />
      </DocPlaceholder>
    );
  return <Example key={info.id + "-" + seq} info={info} seq={seq} />;
}
