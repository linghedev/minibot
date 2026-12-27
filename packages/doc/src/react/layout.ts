/**
 * 按依赖关系分层。环路无入度为零的顶点时，用声明顺序选一个起点，把回边留给连线层。
 * 排版只读取结构，不读取任务状态、读者选择或时间，所以状态更新不会改变坐标。
 */
import type { Shape } from "#runtime/diagram";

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

/** 长链默认纵向排列，显式给出的坐标和方向优先。 */
export function layout(
  nodes: Shape[],
  edges: Shape[],
  kind: string,
  direction?: string,
  available = Infinity,
) {
  const layers = levels(nodes, edges);
  const longest = Math.max(1, ...layers.map((layer) => layer.length));
  const vertical =
    direction === "TB" ||
    direction === "vertical" ||
    (!direction && layers.length > 4 && longest < layers.length);
  const explicit = nodes.some((n) => n.props.x || n.props.y);
  const width = kind === "er" ? 190 : explicit ? 132 : 152;
  const height =
    kind === "er"
      ? Math.max(90, ...nodes.map((n) => 48 + 18 * (n.props.detail?.split("|").length ?? 1)))
      : 68;
  const labels = edges.some((e) => e.props.label);
  const gapX = labels && !vertical ? 100 : 48,
    gapY = labels && vertical ? 84 : 64;
  const vertices = new Map<string, Vertex>();
  const groups = new Map<string, Vertex[]>();
  for (const [level, layer] of layers.entries()) {
    for (const [index, node] of layer.entries()) {
      const center = index + (longest - layer.length) / 2;
      const vertex = {
        ...node,
        x: size(node.props.x, 26 + (vertical ? center : level) * (width + gapX)),
        y: size(node.props.y, 42 + (vertical ? level : center) * (height + gapY)),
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
  const W = Math.max(230, ...all.map((v) => v.x + v.w + 32)),
    H = Math.max(148, ...all.map((v) => v.y + v.h + 38));
  // 窄栏先缩短横向间距，同时保留纵向阅读高度。过密的图仍可横向滚动。
  const ratio = kind === "er" ? 1 : Math.min(1, Math.max(0.55, available / W));
  if (ratio < 1)
    for (const vertex of all) {
      vertex.x *= ratio;
      vertex.w *= ratio;
    }
  return { vertices, groups, width: W * ratio, height: H, vertical, compact: ratio < 0.84 };
}

/** 同轴邻居直连，斜向依赖用曲线。跨层的长边从侧面绕行，手动定位的反向边也从目标的近端进入。 */
export function connector(a: Vertex, b: Vertex, vertical: boolean) {
  const ax = a.x + a.w / 2,
    ay = a.y + a.h / 2,
    bx = b.x + b.w / 2,
    by = b.y + b.h / 2;
  const dx = Math.abs(ax - bx),
    dy = Math.abs(ay - by);
  if (a.id === b.id)
    return {
      path: `M${a.x + a.w} ${ay} h18 v-${a.h / 2 + 14} H${ax} V${a.y - 4}`,
      x: ax + 20,
      y: a.y - 19,
      room: 8,
    };
  const down = dy > a.h && (vertical || dx < a.w);
  if (down && dy < 2 * a.h + 92) {
    const sign = Math.sign(by - ay);
    const from = ay + (sign * a.h) / 2,
      to = by - sign * (b.h / 2 + 4);
    const mid = (from + to) / 2;
    return {
      path: `M${ax} ${from} C${ax} ${mid} ${bx} ${mid} ${bx} ${to}`,
      x: (ax + bx) / 2,
      y: mid - 3,
      room: 11,
    };
  }
  if (!down && dx > a.w && dx < 2 * a.w + 96) {
    const sign = Math.sign(bx - ax);
    const from = ax + (sign * a.w) / 2,
      to = bx - sign * (b.w / 2 + 4);
    const mid = (from + to) / 2;
    return {
      path: `M${from} ${ay} C${mid} ${ay} ${mid} ${by} ${to} ${by}`,
      x: mid,
      y: (ay + by) / 2 - 8,
      room: Math.max(2, (dx - a.w - 6) / 12),
    };
  }
  if (down) {
    const outside = Math.max(a.x + a.w, b.x + b.w) + 20;
    return {
      path: `M${a.x + a.w} ${ay} H${outside} V${by} H${b.x + b.w + 4}`,
      x: outside - 20,
      y: (ay + by) / 2,
      room: 5,
    };
  }
  const outside = Math.max(a.y + a.h, b.y + b.h) + 23;
  return {
    path: `M${ax} ${a.y + a.h} V${outside} H${bx} V${b.y + b.h + 4}`,
    x: (ax + bx) / 2,
    y: outside - 5,
    room: 9,
  };
}
