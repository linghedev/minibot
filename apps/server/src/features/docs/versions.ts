/**
 * 历史操作只恢复原提交写过的对象。清单里的声明按名称逐个比较，模板和历史设计不会隐式重绑数据源。
 * 共享数据回退必须点名数据集，防止一个文档的整份恢复连带改变其他文档。
 */
import {
  applyDelta,
  canonical,
  diffDocs,
  manifestOf,
  reversion,
  type Delta,
  type DocSnapshot,
  type Manifest,
} from "@minibot/doc";
import type { DocArgs } from "@minibot/protocol";
import { AppError } from "#core/errors.ts";

type Undo = Extract<DocArgs, { op: "undo" }>;
type Restore = Extract<DocArgs, { op: "restoreVersion" }> & { localOnly?: true };
const conflict = () => new AppError("conflict", "所选内容在这次提交后又被修改，请先核对差异");
const invalid = () => new AppError("invalid", "该提交没有修改指定内容");
const same = (a: unknown, b: unknown) => canonical(a) === canonical(b);

function undoManifest(doc: DocSnapshot, before: Manifest, after: Manifest, args: Undo) {
  let modified = false;
  const next = structuredClone(manifestOf(doc));
  for (const section of ["formulas", "actions", "rules", "components", "initial"] as const) {
    if (args.section && section !== args.section) continue;
    const target: Record<string, unknown> = next[section];
    const from = before[section],
      to = after[section];
    for (const key of new Set([...Object.keys(from), ...Object.keys(to)])) {
      if ((args.key && args.key !== key) || same(from[key], to[key])) continue;
      if (!same(target[key], to[key])) throw conflict();
      if (Object.hasOwn(from, key)) target[key] = from[key];
      else delete target[key];
      modified = true;
    }
  }
  if (!args.section) {
    for (const field of ["title", "summary", "roots"] as const) {
      if (same(before[field], after[field])) continue;
      if (!same(next[field], after[field])) throw conflict();
      Object.assign(next, { [field]: before[field] });
      modified = true;
    }
  }
  if (!modified) throw invalid();
  return next;
}

function targetedNodes(doc: DocSnapshot, delta: Delta, inverse: Delta, id: string) {
  if (!Object.hasOwn(delta.nodes, id)) throw invalid();
  const result: Delta = { nodes: {}, rows: {} };
  const affected = new Set([id]);
  for (const key of affected) {
    const now = delta.nodes[key],
      prior = inverse.nodes[key];
    if (now === undefined || prior === undefined) continue;
    if (!same(now, doc.nodes[key] ?? null)) throw conflict();
    result.nodes[key] = prior;
    for (const node of [now, prior]) {
      for (const child of Object.values(node?.slots ?? {}).flat()) {
        if (delta.nodes[child] === null || inverse.nodes[child] === null) affected.add(child);
      }
    }
  }
  function place(now: string[], prior: string[], current: string[]) {
    if (same(now, prior) || !(now.includes(id) || prior.includes(id))) return undefined;
    if (!same(now, current)) throw conflict();
    if (
      !same(
        now.filter((k) => k !== id),
        prior.filter((k) => k !== id),
      )
    )
      throw new AppError("conflict", "同一插槽还包含其他变动，请核对整个提交");
    return prior;
  }
  if (delta.manifest && inverse.manifest) {
    const roots = place(delta.manifest.roots, inverse.manifest.roots, doc.roots);
    if (roots) result.manifest = { ...manifestOf(doc), roots };
  }
  for (const [parent, node] of Object.entries(delta.nodes)) {
    const prior = inverse.nodes[parent],
      current = doc.nodes[parent];
    if (!node || !prior || affected.has(parent)) continue;
    for (const slot of new Set([...Object.keys(node.slots), ...Object.keys(prior.slots)])) {
      const children = place(
        node.slots[slot] ?? [],
        prior.slots[slot] ?? [],
        current?.slots[slot] ?? [],
      );
      if (!children) continue;
      if (!current) throw conflict();
      const replacement = (result.nodes[parent] ??= structuredClone(current));
      if (children.length) replacement.slots[slot] = children;
      else delete replacement.slots[slot];
    }
  }
  return result;
}

/** 撤销时用原提交的结果检查重叠写入。无关字段和其他数据集的更新继续保留。 */
export function undoDelta(doc: DocSnapshot, delta: Delta, inverse: Delta, args: Undo) {
  if (args.nodeId) return reversion(doc, targetedNodes(doc, delta, inverse, args.nodeId));
  if (args.section) {
    if (!delta.manifest || !inverse.manifest) throw invalid();
    return {
      nodes: {},
      rows: {},
      manifest: undoManifest(doc, inverse.manifest, delta.manifest, args),
    } satisfies Delta;
  }
  if (args.datasetId) {
    const name = args.datasetId,
      id = args.rowId;
    if (!delta.rows[name] || (id && !Object.hasOwn(delta.rows[name], id))) throw invalid();
    const select = (value: Delta): Delta => ({
      nodes: {},
      rows: { [name]: id ? { [id]: value.rows[name]![id]! } : value.rows[name]! },
    });
    delta = select(delta);
    inverse = select(inverse);
  }
  const { manifest, ...wrote } = delta;
  const actual = diffDocs(doc, applyDelta(doc, wrote));
  if (Object.keys(actual.nodes).length || Object.keys(actual.rows).length || actual.datasets)
    throw conflict();
  const result = reversion(doc, inverse);
  if (manifest && inverse.manifest)
    result.manifest = undoManifest(doc, inverse.manifest, manifest, args);
  return result;
}

/** 恢复布局沿用当前数据绑定。行范围同时覆盖新增和删除，值相等的行不增加版本。 */
export function publishedDelta(doc: DocSnapshot, published: DocSnapshot, args: Restore) {
  if (args.scope === "structure")
    return reversion(doc, diffDocs(doc, { ...published, datasets: doc.datasets }, "structure"));
  if (args.localOnly) {
    // 成员只能还原本地内容。旧版和当前版只要有一边引用团队数据，就保留当前绑定及其内容。
    const datasets = { ...published.datasets };
    for (const key of new Set([...Object.keys(datasets), ...Object.keys(doc.datasets)])) {
      const current = doc.datasets[key];
      if (!current?.source && !datasets[key]?.source) continue;
      if (current) datasets[key] = current;
      else delete datasets[key];
    }
    published = { ...published, datasets };
  }
  const name = args.datasetId,
    selected = args.rowIds && new Set(args.rowIds);
  if (name) {
    const current = doc.datasets[name],
      old = published.datasets[name];
    if (!current || !old) throw new AppError("invalid", "该数据集不同时存在于当前文档和所选版本中");
    if (selected)
      for (const id of selected)
        if (!current.rows[id] && !old.rows[id]) throw new AppError("invalid", `没有记录 ${id}`);
  }
  const delta = diffDocs(doc, published, args.scope);
  for (const [key, changes] of Object.entries(delta.rows)) {
    if (name && key !== name) {
      delete delta.rows[key];
      continue;
    }
    const data = doc.datasets[key];
    for (const [id, value] of Object.entries(changes))
      if ((selected && !selected.has(id)) || same(data?.rows[id]?.values, value?.values))
        delete changes[id];
    if (!Object.keys(changes).length) delete delta.rows[key];
    else if (data?.source && !name)
      throw new AppError("conflict", `${key} 是共享数据集，请用 data 和 datasetId 单独恢复`);
  }
  return reversion(doc, delta);
}

/** 允许新增本地数据集及兼容的列变化。不能用历史操作删除非空数据集、清空授权或替换共享绑定。 */
export function checkDefinitions(doc: DocSnapshot, delta: Delta) {
  for (const [name, next] of Object.entries(delta.datasets ?? {})) {
    const current = doc.datasets[name];
    if (current?.source || next?.source || (!next && Object.keys(current?.rows ?? {}).length))
      throw new AppError("conflict", "数据源或列定义不同，请先单独处理数据绑定");
  }
}
