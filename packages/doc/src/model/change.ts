/**
 * 只复制发生改变的节点或数据集。变更和反向变更都只含被改动的对象，
 * 历史回放与在线同步使用同一个应用函数。
 */
import type { Change, Dataset, Delta, DocRow, DocSnapshot, Manifest } from "#schema/index";

/** 数据和节点单独存储，清单不含宿主的 ID 与提交位置。 */
export function manifestOf(doc: DocSnapshot): Manifest {
  const { docId: _docId, seq: _seq, nodes: _nodes, datasets: _datasets, ...manifest } = doc;
  return manifest;
}

/** 稳定比较 JSON 对象，数据库可能改变字段顺序。数组顺序保留。 */
export function canonical(value: unknown): string {
  return JSON.stringify(value, (_key, part: unknown) =>
    part && typeof part === "object" && !Array.isArray(part)
      ? Object.fromEntries(
          Object.entries(part).toSorted(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)),
        )
      : part,
  );
}

/** 对已验证、同源的提交做一次原子回放。调用方负责保证序号连续。 */
export function applyDelta(doc: DocSnapshot, delta: Delta, seq = doc.seq + 1): DocSnapshot {
  return advance(doc, doc, delta, seq);
}

/** 依次应用同源的一批变更，不修改原快照。调用方核对连续性，反向回放的 seq 填应用后的序号。 */
export function replayChanges(base: DocSnapshot, changes: readonly Change[]) {
  let current = base;
  for (const { delta, seq } of changes) current = advance(base, current, delta, seq);
  return current;
}

function advance(base: DocSnapshot, doc: DocSnapshot, delta: Delta, seq: number): DocSnapshot {
  // 首次写入时复制索引。中间状态不对外可见，同一批后续变更可以复用新索引。
  let nodes = doc.nodes;
  if (Object.keys(delta.nodes).length) {
    if (nodes === base.nodes) nodes = { ...nodes };
    for (const [id, node] of Object.entries(delta.nodes))
      if (node) nodes[id] = node;
      else delete nodes[id];
  }
  let datasets = doc.datasets;
  if (delta.datasets || Object.keys(delta.rows).length) {
    if (datasets === base.datasets) datasets = { ...datasets };
    for (const [name, data] of Object.entries(delta.datasets ?? {})) {
      if (!data) {
        delete datasets[name];
        continue;
      }
      const order = delta.columnOrder?.[name];
      const columns = order
        ? Object.fromEntries(
            [...new Set([...order, ...Object.keys(data.columns)])]
              .filter((key) => Object.hasOwn(data.columns, key))
              .map((key) => [key, data.columns[key]!]),
          )
        : data.columns;
      datasets[name] = { ...data, columns, rows: datasets[name]?.rows ?? {} };
    }
    for (const [name, rows] of Object.entries(delta.rows)) {
      const data = datasets[name];
      if (!data) {
        if (delta.datasets?.[name] === null) continue;
        throw new Error(`增量缺少数据集 ${name}`);
      }
      if (data.window !== undefined) {
        datasets[name] = { ...data, window: seq };
        continue;
      }
      const next =
        data.rows === base.datasets[name]?.rows ? { ...data, rows: { ...data.rows } } : data;
      const order = delta.insertOrder?.[name];
      const ids = order ? new Set([...order, ...Object.keys(rows)]) : Object.keys(rows);
      for (const id of ids) {
        const row = rows[id];
        if (row) next.rows[id] = row;
        else delete next.rows[id];
      }
      datasets[name] = next;
    }
  }
  return { ...doc, ...delta.manifest, seq, nodes, datasets };
}

function definition(data: Dataset | undefined) {
  return data ? { columns: data.columns, ...(data.source && { source: data.source }) } : null;
}

/** 求两个完整状态间的最小对象差异。结构恢复可不比较业务记录。 */
export function diffDocs(
  from: DocSnapshot,
  to: DocSnapshot,
  scope: "all" | "structure" | "data" = "all",
): Delta {
  const result: Delta = { nodes: {}, rows: {} };
  if (scope !== "data") {
    if (canonical(manifestOf(from)) !== canonical(manifestOf(to))) result.manifest = manifestOf(to);
    for (const key of new Set([...Object.keys(from.nodes), ...Object.keys(to.nodes)])) {
      const x = from.nodes[key],
        y = to.nodes[key];
      if (x !== y && canonical(x) !== canonical(y)) result.nodes[key] = y ?? null;
    }
  }
  for (const name of new Set([...Object.keys(from.datasets), ...Object.keys(to.datasets)])) {
    const x = from.datasets[name],
      y = to.datasets[name];
    if (x === y) continue;
    if (scope !== "data" && canonical(definition(x)) !== canonical(definition(y)))
      (result.datasets ??= {})[name] = definition(y);
    if (scope === "structure" || (scope === "data" && (!x || !y))) continue;
    for (const key of new Set([...Object.keys(x?.rows ?? {}), ...Object.keys(y?.rows ?? {})])) {
      const a = x?.rows[key],
        b = y?.rows[key];
      if (a !== b && canonical(a) !== canonical(b)) (result.rows[name] ??= {})[key] = b ?? null;
    }
  }
  return result;
}

/** 撤销或回退时重发新版本，不能让持有旧版本的调用方覆盖后来的记录。 */
export function reversion(doc: DocSnapshot, delta: Delta) {
  const next = structuredClone(delta);
  for (const [id, node] of Object.entries(next.nodes))
    if (node) node.version = (doc.nodes[id]?.version ?? doc.seq) + 1;
  for (const [name, rows] of Object.entries(next.rows)) {
    for (const [id, row] of Object.entries(rows))
      if (row) row.version = (doc.datasets[name]?.rows[id]?.version ?? doc.seq) + 1;
  }
  return next;
}

/** 冲突只携带目标对象和当前版本，调用者可据此重试。 */
export class DocConflict extends Error {
  readonly current: { id: string; version: number; values?: DocRow["values"] | undefined };
  constructor(id: string, version: number, values?: DocRow["values"]) {
    super(`${id} 版本冲突，当前版本 ${version}`);
    this.current = { id, version, values };
  }
}
