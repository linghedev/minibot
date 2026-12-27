/**
 * 大纲、单节点、单记录、历史、增量与阅读器查询。多次读取在同一数据库快照内完成。
 * Bot 默认得到标识、依赖与版本，不把全文或全部记录带进模型上下文。
 */
import { project, type Delta, type TableQuery, type TablePage } from "@minibot/doc";
import type { DocArgs } from "@minibot/protocol";
import type { DocPage, DocUpdates, DocRevision } from "@minibot/protocol/api";
import type { Db, Executor } from "#core/db/client.ts";
import { AppError } from "#core/errors.ts";
import { docRepo, type DocumentRecord } from "./docs.repository.ts";
import { historyRepo } from "./history.repository.ts";
import { dataRepo } from "./data.repository.ts";
import { presentDoc } from "./docs.presenter.ts";
import { actionRepo } from "./actions.repository.ts";
import { receipt } from "./actions.service.ts";
import { active } from "./validation.ts";
import { disabledComponents } from "./assets.service.ts";

type Read = Extract<
  DocArgs,
  { op: "outline" | "read" | "changes" | "history" | "requests" | "query" }
>;
const options = { isolationLevel: "repeatable read", accessMode: "read only" } as const;

async function outline(tx: Executor, row: DocumentRecord, args: Extract<Read, { op: "outline" }>) {
  const nodes = new Map((await docRepo.outline(tx, row.id)).map((node) => [node.id, node]));
  const items: {
    id: string;
    parent?: string | undefined;
    depth: number;
    type: string;
    title: string | null;
    version: number;
  }[] = [];
  function visit(id: string, depth: number, parent?: string) {
    const node = nodes.get(id);
    if (!node) throw new AppError("not-found", "找不到指定的上级节点");
    items.push({ id, depth, parent, type: node.type, title: node.title, version: node.version });
    if (depth < args.depth)
      for (const key of Object.values(node.slots).flat()) visit(key, depth + 1, id);
  }
  for (const root of args.parent ? [args.parent] : row.manifest.roots) visit(root, 1);
  const { manifest } = row;
  const datasets = (await dataRepo.bindings(tx, row.id)).map(({ alias, data }) => ({
    alias,
    columns: data.columns,
    ...(!data.owner && { source: data.id }),
  }));
  return {
    seq: row.seq,
    title: manifest.title,
    summary: manifest.summary,
    maintainer: row.maintainer,
    datasets,
    formulas: Object.keys(manifest.formulas),
    actions: Object.keys(manifest.actions),
    rules: Object.keys(manifest.rules),
    components: Object.fromEntries(
      Object.entries(manifest.components).map(([k, v]) => [k, v.version]),
    ),
    total: items.length,
    nodes: items.slice(args.offset, args.offset + args.limit),
    publications: await docRepo.publications(tx, row.id),
  };
}

function selectDelta(delta: Delta, args: Extract<Read, { op: "history" | "changes" }>) {
  const { nodeId, datasetId, rowId, section, key } = args;
  if (section) {
    const fields = delta.manifest?.[section];
    return { section, ...(key ? { key, value: fields?.[key] ?? null } : { value: fields }) };
  }
  if (nodeId) return { nodes: { [nodeId]: delta.nodes[nodeId]! }, rows: {} };
  if (!datasetId) return delta;
  const rows = delta.rows[datasetId]!;
  return { nodes: {}, rows: { [datasetId]: rowId ? { [rowId]: rows[rowId]! } : rows } };
}

/** 打开完整阅读器和按需读取的接口共用版本校验与回收站判断。 */
export function createReadsService(db: Db) {
  async function read(args: Read) {
    return db.transaction(async (tx) => {
      const row = await docRepo.get(tx, args.docId);
      active(row);
      const { id, seq, manifest } = row;
      switch (args.op) {
        case "outline":
          return outline(tx, row, args);
        case "read": {
          if (args.section) {
            const group = args.section === "permissions" ? row.access : manifest[args.section];
            const value = args.key
              ? Object.entries(group).find(([key]) => key === args.key)?.[1]
              : group;
            if (value === undefined) throw new AppError("not-found", "未找到声明");
            return { seq, value };
          }
          if (args.nodeId) {
            const node = await docRepo.node(tx, id, args.nodeId);
            if (!node) throw new AppError("not-found", "没有该节点");
            return {
              seq,
              nodeId: args.nodeId,
              ...node,
              ...(args.fields && { props: project(node.props, args.fields) }),
            };
          }
          if (!args.datasetId)
            return {
              seq,
              title: manifest.title,
              summary: manifest.summary,
              roots: manifest.roots,
              maintainer: row.maintainer,
            };
          const [binding] = await dataRepo.bindings(tx, id, [args.datasetId]);
          if (!binding) throw new AppError("not-found", "没有该数据集");
          if (!args.rowId)
            return { seq, columns: binding.data.columns, access: binding.data.access };
          const [item] = await dataRepo.records(tx, binding.data.id, [args.rowId]);
          if (!item?.values) throw new AppError("not-found", "没有该记录");
          return {
            seq,
            ...item,
            values: args.fields ? project(item.values, args.fields) : item.values,
          };
        }
        case "requests":
          return {
            seq,
            requests: (await actionRepo.list(tx, id, args)).map((item) => ({
              ...receipt(item),
              action: item.actionId,
              target: item.target,
              inputs: item.inputs,
              runId: item.runId,
              external: !!item.shareId,
            })),
          };
        case "history":
        case "changes": {
          const history = args.op === "history";
          const since = history ? 0 : args.since;
          const raw = await docRepo.log(
            tx,
            id,
            since,
            args.limit + 1,
            history,
            history ? args.offset : 0,
            args,
          );
          const commits = raw
            .slice(0, args.limit)
            .map((item) => ({ ...item, delta: selectDelta(item.delta, args) }));
          const more = raw.length > args.limit;
          return { seq, commits, more, nextSeq: more ? commits.at(-1)?.seq : seq };
        }
        case "query": {
          const { query } = args;
          const aliases = [query.dataset, ...(query.join ? [query.join.dataset] : [])];
          const bindings = await dataRepo.bindings(tx, id, aliases);
          const data = bindings.find((item) => item.alias === query.dataset);
          if (!data) throw new AppError("not-found", "没有该数据集");
          return {
            seq,
            ...(await dataRepo.query(
              tx,
              data,
              query,
              bindings.find((item) => item.alias === query.join?.dataset),
            )),
          };
        }
      }
    }, options);
  }
  async function page(id: string, query: TableQuery): Promise<TablePage> {
    return db.transaction(async (tx) => {
      const row = await docRepo.get(tx, id);
      active(row);
      const [binding] = await dataRepo.bindings(tx, id, [query.dataset]);
      if (!binding) throw new AppError("not-found", "没有该数据集");
      const result = await dataRepo.query(tx, binding, query);
      if (!("rows" in result)) throw new AppError("invalid", "分页查询不能返回汇总结果");
      return { seq: row.seq, rows: result.rows, total: result.total };
    }, options);
  }
  async function open(id: string, seq?: number, actor?: string, windows = false): Promise<DocPage> {
    return db.transaction(async (tx) => {
      const row = await docRepo.get(tx, id);
      active(row);
      const snapshot = await docRepo.snapshot(tx, row, seq, windows ? "windows" : "complete");
      const [pinned] = seq === undefined ? [] : await docRepo.publications(tx, id, seq);
      return {
        snapshot,
        info: presentDoc({ ...row, title: row.manifest.title, summary: row.manifest.summary }),
        ...(pinned && { publication: { ...pinned, createdAt: pinned.createdAt.getTime() } }),
        receipts: seq ? [] : (await actionRepo.list(tx, id)).map((item) => receipt(item, actor)),
        disabled: await disabledComponents(tx, snapshot.components),
      };
    }, options);
  }
  async function readChanges(
    id: string,
    since: number,
    actor?: string,
    windows: string[] = [],
  ): Promise<DocUpdates> {
    return db.transaction(async (tx) => {
      const row = await docRepo.get(tx, id);
      active(row);
      const entries = await docRepo.log(tx, id, since, 50, false, 0, {}, windows);
      const changes = entries.map(({ seq, delta }) => ({ seq, delta }));
      const nextSeq = changes.at(-1)?.seq ?? since;
      const resetRequired = since > row.seq || (since < row.seq && changes[0]?.seq !== since + 1);
      return {
        info: presentDoc({ ...row, title: row.manifest.title, summary: row.manifest.summary }),
        changes,
        nextSeq,
        more: nextSeq < row.seq,
        receipts: (await actionRepo.list(tx, id)).map((item) => receipt(item, actor)),
        disabled: await disabledComponents(tx, row.manifest.components),
        resetRequired,
      };
    }, options);
  }
  async function timeline(id: string, query: { before?: number | undefined; limit: number }) {
    return db.transaction(async (tx) => {
      const row = await docRepo.get(tx, id);
      active(row);
      return historyRepo.list(tx, row, query.before, query.limit);
    }, options);
  }
  async function revision(id: string, seq: number): Promise<DocRevision> {
    return db.transaction(async (tx) => {
      const row = await docRepo.get(tx, id);
      active(row);
      const snapshot = await historyRepo.snapshot(tx, row, seq);
      const commit = seq > 1 ? await docRepo.bySeq(tx, id, seq) : undefined;
      return {
        snapshot,
        ...(commit && { inverse: commit.inverse }),
        disabled: await disabledComponents(tx, snapshot.components),
      };
    }, options);
  }
  return { read, open, page, changes: readChanges, history: timeline, revision };
}
