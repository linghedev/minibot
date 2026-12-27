/**
 * 工程图只投影声明过的节点和边。编号、分组和连线取自文档结构，
 * 标签和进度在读取时求值。Markdown 和交互阅读器共用同一份结果。
 */
import type { Values } from "#schema/index";
import { display, interpolate, status, type Props } from "./data.ts";
import type { ReadingView } from "./view.ts";

/** 图中每个元素都保留文档 ID。未显式绑定任务时使用节点自身的 ID。 */
export type Shape = { id: string; props: Props };

/** 顶点优先读取绑定的任务，未绑定数据集时继承外层 Repeat 的记录。隐藏顶点的相邻边不参与展示。 */
export function diagram(view: ReadingView, p: Props, keys: string[], row?: Values) {
  const dataset = p["bind:status"];
  const tasks = dataset ? view.doc.datasets[dataset]?.rows : undefined;
  const nodes: Shape[] = [],
    edges: Shape[] = [];
  for (const id of keys) {
    const child = view.nodes[id]!;
    const vertex = child.type === "Node";
    const taskId = child.props.taskId ?? id;
    const task = vertex && tasks && Object.hasOwn(tasks, taskId) ? tasks[taskId] : undefined;
    const values = vertex && dataset ? (task ? { ...task.values, _id: taskId } : {}) : row;
    if (child.props.visible && !view.evaluate(child.props.visible, values)) continue;
    const props = Object.fromEntries(
      Object.entries(child.props).map(([key, value]) => [
        key,
        ["from", "to", "taskId"].includes(key) ? value : interpolate(view, value, values),
      ]),
    );
    if (vertex) {
      const state = task?.values[p.status ?? "status"];
      if (state != null) props.status = String(state);
      if (task?.values.title && !props.description) props.description = String(task.values.title);
      nodes.push({ id, props });
    } else edges.push({ id, props });
  }
  const byId = new Map(nodes.map((n) => [n.id, n]));
  return {
    nodes,
    byId,
    edges: edges.filter((e) => byId.has(e.props.from!) && byId.has(e.props.to!)),
  };
}

/** 缺少数值时不画进度。超过目标的实际数字完整保留，图形只画到终点。 */
export function measure(p: Props) {
  const value = p.value?.trim(),
    max = p.max?.trim();
  if (!value) return { text: "", fraction: undefined };
  const n = Number(value),
    m = Number(max);
  const valid = Number.isFinite(n),
    hasMax = Number.isFinite(m) && m > 0;
  const amount = valid ? display(n) : value;
  const text = amount + (hasMax ? " / " + display(m) : "") + (p.unit ? " " + p.unit : "");
  return { text, fraction: valid && hasMax ? Math.min(1, Math.max(0, n / m)) : undefined };
}

/** 顺序取节点首次声明的位置，同一组在图形切换和数据刷新后仍用同一颜色。 */
export function partitions(nodes: Shape[]) {
  const named = nodes.some((n) => n.props.group);
  const groups = new Map<string, Shape[]>();
  for (const node of nodes) {
    const id = named ? node.props.group || "" : node.id;
    if (!groups.has(id)) groups.set(id, []);
    groups.get(id)!.push(node);
  }
  return [...groups].map(([id, members]) => ({
    id,
    title: named ? id || "其他" : (members[0]!.props.label ?? id),
    members,
    illustration: members.find((n) => n.props.kind)?.props.kind,
    state: groupStatus(members),
  }));
}

function groupStatus(nodes: Shape[]) {
  const states = nodes.map((n) => status(n.props.status));
  for (const tone of ["negative", "warning", "active", "muted"]) {
    const current = states.find((s) => s.tone === tone);
    if (current) return current;
  }
  return states.every((s) => s.tone === "positive") ? status("done") : status(undefined);
}

/** 汇总成员需要唯一负责人。只有能完整表达所有交接关系时才使用专门的汇报布局。 */
export function teamStructure(nodes: Shape[], edges: Shape[]) {
  const lead = nodes.filter((n) => n.props.kind === "lead");
  const reports = nodes.filter((n) => n.props.kind === "document");
  const people = nodes.filter((n) => !["lead", "document"].includes(n.props.kind ?? ""));
  if (lead.length !== 1 || reports.length > 1 || !people.length || people.length > 24) return;
  const hub = lead[0]!,
    report = reports[0];
  if (edges.length) {
    const required = new Map(people.map((n) => [n.id, hub.id]));
    if (report) required.set(hub.id, report.id);
    for (const e of edges) {
      const { from, to, kind } = e.props;
      if (
        !from ||
        !to ||
        required.get(from) !== to ||
        kind === "both" ||
        e.props.label ||
        e.props.detail ||
        e.props.time
      )
        return;
      required.delete(from);
    }
    if (required.size) return;
  }
  return { people, hub, report };
}

/** 只有相邻分组之间的简单单向依赖才适合分行展示，带标注、回边或明确坐标的图保留原始拓扑。 */
export function moduleRows(groups: ReturnType<typeof partitions>, edges: Shape[]) {
  if (groups.length < 2 || groups.length > 12 || !edges.length) return;
  const ports = new Map<string, { row: number; center: number }>();
  for (const [row, group] of groups.entries()) {
    if (group.members.length > 2) return;
    for (const [i, n] of group.members.entries()) {
      if (n.props.x || n.props.y) return;
      ports.set(n.id, { row, center: ((i + 0.5) * 100) / group.members.length });
    }
  }
  const rows = groups.map((group) => ({
    ...group,
    links: [] as { edge: Shape; start: number; end: number }[],
  }));
  for (const edge of edges) {
    const p = edge.props;
    if (p.label || p.detail || p.time || p.kind === "both") return;
    const a = ports.get(p.from!),
      b = ports.get(p.to!);
    if (!a || !b || b.row !== a.row + 1) return;
    rows[a.row]!.links.push({ edge, start: a.center, end: b.center });
  }
  if (rows.slice(0, -1).some((row) => !row.links.length)) return;
  return rows;
}
