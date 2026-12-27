/**
 * 按依赖关系分层。环路无入度为零的顶点时，用声明顺序选一个起点，把回边留给连线层。
 * 排版只读取结构，不读取任务状态、读者选择或时间，所以状态更新不会改变坐标。
 */
import type { DocNode } from "#schema/index";

/** 顶点和连线都用文档节点 ID 寻址，业务任务 ID 只用来取值。 */
export type Shape = { id: string; props: DocNode["props"] };

/** 排版结果以视图坐标标识，缩放和平移不写回文档。 */
export type Vertex = Shape & { x: number; y: number; w: number; h: number };

function levels(nodes: Shape[], edges: Shape[]) {
  const left = new Map(nodes.map((node) => [node.id, node]));
  const result: Shape[][] = [];
  while (left.size) {
    const targets = new Set(
      edges
        .filter((edge) => left.has(edge.props.from!) && edge.props.from !== edge.props.to)
        .map((edge) => edge.props.to),
    );
    const layer = [...left.values()].filter((node) => !targets.has(node.id));
    if (!layer.length) layer.push(left.values().next().value!);
    for (const node of layer) left.delete(node.id);
    result.push(layer);
  }
  return result;
}

function size(value: string | undefined, fallback: number) {
  return value && Number.isFinite(Number(value))
    ? Math.min(10000, Math.max(24, Number(value)))
    : fallback;
}

/** 时序图按消息顺序布局，其他图按层布局，提供 x/y 的顶点可手动指定位置。 */
export function layout(nodes: Shape[], edges: Shape[], kind: string, direction?: string) {
  const sequence = kind === "sequence",
    vertical = direction === "TB" || direction === "vertical";
  const layers = sequence ? nodes.map((n) => [n]) : levels(nodes, edges);
  const longest = Math.max(1, ...layers.map((layer) => layer.length));
  const width = kind === "er" ? 190 : sequence ? 144 : 132;
  const height =
    kind === "er"
      ? Math.max(90, ...nodes.map((n) => 48 + 18 * (n.props.detail?.split("|").length ?? 1)))
      : sequence
        ? 44
        : 68;
  const gapX = sequence ? 70 : 46,
    gapY = vertical ? 58 : 50;
  const vertices = new Map<string, Vertex>();
  const groups = new Map<string, Vertex[]>();
  for (const [level, layer] of layers.entries()) {
    for (const [index, node] of layer.entries()) {
      const center = index + (longest - layer.length) / 2;
      const vertex = {
        ...node,
        x: size(node.props.x, 26 + (vertical ? center : level) * (width + gapX)),
        y: size(node.props.y, 48 + (vertical ? level : center) * (height + gapY)),
        w: width,
        h: height,
      };
      vertices.set(node.id, vertex);
      if (node.props.group) {
        if (!groups.has(node.props.group)) groups.set(node.props.group, []);
        groups.get(node.props.group)!.push(vertex);
      }
    }
  }
  const all = [...vertices.values()];
  const W = Math.max(300, ...all.map((v) => v.x + v.w + 26)),
    H = Math.max(148, ...all.map((v) => v.y + v.h + (sequence ? edges.length * 52 + 56 : 38)));
  return { vertices, groups, width: W, height: H, vertical, sequence };
}

/** 回边绕开节点。方向相同的边用正交折线，平行和自环也保留箭头。 */
export function connector(a: Vertex, b: Vertex, vertical: boolean) {
  const ax = a.x + a.w / 2,
    ay = a.y + a.h / 2,
    bx = b.x + b.w / 2,
    by = b.y + b.h / 2;
  if (a.id === b.id)
    return {
      path: `M${a.x + a.w} ${ay} h16 v-${a.h / 2 + 12} H${ax} V${a.y - 3}`,
      x: ax + 20,
      y: a.y - 18,
    };
  if (vertical && by > ay + a.h) {
    const middle = (a.y + a.h + b.y) / 2;
    return {
      path: `M${ax} ${a.y + a.h} V${middle} H${bx} V${b.y - 4}`,
      x: (ax + bx) / 2,
      y: middle - 5,
    };
  }
  if (!vertical && bx > ax + a.w) {
    const middle = (a.x + a.w + b.x) / 2;
    return {
      path: `M${a.x + a.w} ${ay} H${middle} V${by} H${b.x - 4}`,
      x: middle,
      y: (ay + by) / 2 - 7,
    };
  }
  if (vertical) {
    const outside = Math.max(a.x + a.w, b.x + b.w) + 17;
    return {
      path: `M${a.x + a.w} ${ay} H${outside} V${by} H${b.x + b.w + 4}`,
      x: outside,
      y: (ay + by) / 2,
    };
  }
  const outside = Math.max(a.y + a.h, b.y + b.h) + 23;
  return {
    path: `M${ax} ${a.y + a.h} V${outside} H${bx} V${b.y + b.h + 4}`,
    x: (ax + bx) / 2,
    y: outside - 5,
  };
}
