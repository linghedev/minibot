/**
 * 计算分享界面能选择的列，宿主用同一算法复核。普通表格可以收窄列，
 * 图和模板中逐行引用的值必须随组件一起保留或一起移除。
 */
import { summaryPlan } from "./summary.ts";
import type { DocSnapshot, DocNode } from "#schema/index";

type Selection = { keys: string[]; required: string[]; labels: Record<string, string> };
const split = (text?: string) =>
  text
    ?.split(",")
    .map((k) => k.trim())
    .filter(Boolean) ?? [];

/** 根据已经展开且处于分享范围内的节点取直接使用的列。只用来计算汇总值的列不产生明细权限。 */
export function shareFields(
  doc: DocSnapshot,
  nodes: Record<string, DocNode>,
  selection = Object.values(nodes),
) {
  const result: Record<string, Selection> = {};
  for (const node of selection) {
    const { props: p, type } = node;
    if (!["Table", "Chart", "Field", "FlowGraph", "Repeat"].includes(type)) continue;
    const name = p.rows || p["bind:status"];
    if (!name) continue;
    const columns = doc.datasets[name]!.columns;
    const group: Selection = (result[name] ??= { keys: [], required: [], labels: {} });
    function add(key: string | undefined, required = true, label?: string) {
      if (!key || !Object.hasOwn(columns, key)) return;
      if (!group.keys.includes(key)) group.keys.push(key);
      if (required && !group.required.includes(key)) group.required.push(key);
      if (label) group.labels[key] = label;
    }
    const summary = summaryPlan(type, p, columns);
    if (summary) {
      for (const key of [summary.x, ...summary.fields]) add(key);
    } else if (type === "Table") {
      const labels = split(p.labels);
      for (const [index, key] of (p.columns ? split(p.columns) : Object.keys(columns)).entries())
        add(key, false, labels[index]);
    }
    if (type === "Chart") for (const key of [...split(p.x), ...split(p.y)]) add(key);
    if (type === "FlowGraph") {
      add(p.status ?? "status");
      if (p.kind === "gantt") {
        add(p.start ?? "start");
        add(p.end ?? "end");
        add(p.label ?? "title");
      }
    }
    if (type === "Repeat") {
      function visit(child: string) {
        const current = nodes[child];
        if (!current) return;
        for (const value of Object.values(current.props))
          for (const match of value.matchAll(/\brow\.([\p{L}\p{N}_-]+)/gu)) add(match[1]);
        if (current.type !== "Repeat")
          for (const id of Object.values(current.slots).flat()) visit(id);
      }
      for (const child of node.slots.default ?? []) visit(child);
    }
    for (const key of [p.column, p.selectBy, p.field, p.group, p.sort]) add(key);
    for (const [key, value] of Object.entries(p))
      if (key.startsWith("filter:") && (value.startsWith("view.") || value.startsWith("row.")))
        add(key.slice(7), type !== "Table" || !!summary);
  }
  return result;
}
