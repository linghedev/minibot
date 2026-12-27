/**
 * 将 Bot 的操作变成可原子提交的差异。记录写入只要求宿主提供目标行及列定义。
 * 对节点改动做最终结构检查，允许同一事务内先删后修引用。
 */
import {
  type Dataset,
  type DocNode,
  type DocSnapshot,
  type Delta,
  type DocPatch,
  type Operation,
  patchSchema,
} from "#schema/index";
import { applyDelta, DocConflict, diffDocs } from "#model/change";
import { checkValues } from "#model/query";
import { descendants, lockComponents, validateStructure } from "./compile.ts";
import { parseSource } from "./parse.ts";

/** 纯记录事务可以仅锁定目标行，不必加载文档树。 */
export function isRowOp(op: Operation): op is Extract<Operation, { rowId: string }> {
  return "rowId" in op;
}

/** 校验写集并同时保留前值。同一条记录在一个补丁里只能出现一次。 */
export function planRows(datasets: Record<string, Dataset>, ops: Operation[]) {
  const delta: Delta = { nodes: {}, rows: {} },
    inverse: Delta = { nodes: {}, rows: {} };
  for (const op of ops) {
    if (!isRowOp(op)) continue;
    const { datasetId: name, rowId: id } = op;
    const data = datasets[name];
    if (!data) throw new Error(`找不到数据集 ${name}`);
    const changes = (delta.rows[name] ??= {});
    if (Object.hasOwn(changes, id)) throw new Error(`请合并同一行 ${name}/${id} 的操作`);
    const row = data.rows[id];
    if (op.op === "insertRow" ? row : !row || op.expectedVersion !== row.version)
      throw new DocConflict(`${name}/${id}`, row?.version ?? 0, row?.values);
    (inverse.rows[name] ??= {})[id] = row ?? null;
    if (op.op === "deleteRow") changes[id] = null;
    else {
      checkValues(data.columns, op.set);
      changes[id] = { values: { ...row?.values, ...op.set }, version: (row?.version ?? 0) + 1 };
    }
  }
  return { delta, inverse };
}

function detach(doc: DocSnapshot, id: string) {
  const rootIndex = doc.roots.indexOf(id);
  if (rootIndex >= 0) {
    doc.roots.splice(rootIndex, 1);
    return { slot: "default", before: doc.roots[rootIndex] };
  }
  for (const [parent, node] of Object.entries(doc.nodes)) {
    for (const [slot, keys] of Object.entries(node.slots)) {
      const index = keys.indexOf(id);
      if (index === -1) continue;
      const rest = keys.filter((k) => k !== id);
      doc.nodes[parent] = {
        ...node,
        version: node.version + 1,
        slots: { ...node.slots, [slot]: rest },
      };
      return { parent, slot, before: rest[index] };
    }
  }
  throw new Error(`找不到 ${id} 的上级节点`);
}
function attach(
  doc: DocSnapshot,
  place: { parent?: string | undefined; slot: string; before?: string | undefined },
  ids: string[],
) {
  const { parent, slot, before } = place;
  const node = parent ? doc.nodes[parent] : undefined;
  if ((parent && !node) || (!parent && slot !== "default")) throw new Error("插入位置无效");
  const keys = node ? [...(node.slots[slot] ?? [])] : doc.roots;
  const index = before ? keys.indexOf(before) : keys.length;
  if (index < 0) throw new Error("参照节点不存在或不在指定插槽内");
  keys.splice(index, 0, ...ids);
  if (parent && node)
    doc.nodes[parent] = {
      ...node,
      version: node.version + 1,
      slots: { ...node.slots, [slot]: keys },
    };
}

function changeNode(
  doc: DocSnapshot,
  op: Extract<Operation, { nodeId: string }>,
  current: DocNode,
) {
  const id = op.nodeId;
  if (op.op === "updateNode") {
    const props = { ...current.props, ...op.set };
    for (const key of op.unset ?? []) delete props[key];
    doc.nodes[id] = { ...current, version: current.version + 1, props };
    return;
  }
  const place = detach(doc, id);
  const ids = descendants(doc, [id]);
  if (op.op === "move") {
    if (op.parent && ids.has(op.parent)) throw new Error("节点不能移动到自身内部");
    attach(doc, op, [id]);
    doc.nodes[id] = { ...current, version: current.version + 1 };
    return;
  }
  const removed = new Map<string, DocNode>();
  for (const key of ids) {
    removed.set(key, doc.nodes[key]!);
    delete doc.nodes[key];
  }
  if (op.op === "replace") {
    const fragment = parseSource(op.source, Object.keys(doc.nodes));
    if (fragment.roots.length !== 1 || fragment.roots[0] !== id)
      throw new Error("替换必须保留根节点的 id");
    for (const [key, node] of Object.entries(fragment.nodes)) {
      node.version = (removed.get(key)?.version ?? 0) + 1;
      doc.nodes[key] = node;
    }
    attach(doc, place, [id]);
  }
}

/** 所有前提都针对原提交。返回前不修改输入；失败不产生任何部分结果。 */
export function planPatch(doc: DocSnapshot, input: DocPatch) {
  const patch = patchSchema.parse(input);
  if (patch.expectedSeq !== undefined && patch.expectedSeq !== doc.seq)
    throw new DocConflict(doc.docId, doc.seq);
  if (patch.ops.every(isRowOp)) {
    const plan = planRows(doc.datasets, patch.ops);
    return { ...plan, snapshot: applyDelta(doc, plan.delta) };
  }
  let next = {
    ...doc,
    nodes: { ...doc.nodes },
    roots: [...doc.roots],
    datasets: { ...doc.datasets },
  };
  const touched = new Set<string>();
  for (const op of patch.ops) {
    if (isRowOp(op)) continue;
    if (op.op !== "updateNode" && patch.expectedSeq === undefined)
      throw new Error("修改结构需要指定 expectedSeq");
    if (op.op === "configure") Object.assign(next, op.set);
    else if (op.op === "declare") {
      for (const section of ["formulas", "components", "initial", "rules", "actions"] as const) {
        const changed = op.set[section];
        if (!changed) continue;
        const values: Record<string, unknown> = { ...next[section] };
        for (const [key, value] of Object.entries(changed)) {
          if (value === null) delete values[key];
          else values[key] = value;
        }
        Object.assign(next, { [section]: values });
      }
    } else if (op.op === "dataset") {
      const key = op.datasetId;
      const data = next.datasets[key];
      if (!op.definition) {
        if (!data || Object.keys(data.rows).length) throw new Error("只能移除空数据集");
        delete next.datasets[key];
      } else {
        if (op.definition.source !== data?.source) throw new Error("共享数据源请通过绑定操作修改");
        if (data?.source) throw new Error("不能在文档中改动共享列");
        for (const row of Object.values(data?.rows ?? {}))
          checkValues(op.definition.columns, row.values);
        next.datasets[key] = { ...op.definition, rows: data?.rows ?? {} };
      }
    } else if (op.op === "insert") {
      const tree = parseSource(op.source, Object.keys(next.nodes));
      Object.assign(next.nodes, tree.nodes);
      attach(next, op, tree.roots);
    } else {
      const node = next.nodes[op.nodeId];
      if (!node || doc.nodes[op.nodeId]?.version !== op.expectedVersion)
        throw new DocConflict(op.nodeId, doc.nodes[op.nodeId]?.version ?? 0);
      if (touched.has(op.nodeId)) throw new Error("请合并相同节点的操作");
      touched.add(op.nodeId);
      changeNode(next, op, node);
    }
  }
  // 父节点可以在同一批内被多次改动。每次提交只升一版，重用已删除的 ID 则从当前提交位置继续。
  for (const [id, node] of Object.entries(next.nodes)) {
    const old = doc.nodes[id];
    if (node !== old) node.version = (old?.version ?? doc.seq) + 1;
  }
  next = applyDelta(next, planRows(next.datasets, patch.ops).delta);
  next.components = lockComponents(next);
  validateStructure(next);
  return { delta: diffDocs(doc, next), inverse: diffDocs(next, doc), snapshot: next };
}
