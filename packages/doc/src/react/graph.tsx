/**
 * 工程图由可寻址的业务顶点和边组成。任务状态取自同一数据集，布局只依赖结构。
 * 平移使用滚动容器，键盘可逐个选择节点，触摸设备保留原生滚动。
 */
import { useId, useMemo, useRef, useState } from "react";
import type { ReadingView } from "#runtime/view";
import { connector, layout, type Shape } from "./layout.ts";
import { display, items, selection, status, type Props } from "#runtime/data";

function Gantt({
  props,
  view,
  focusRow,
}: {
  props: Props;
  view: ReadingView;
  focusRow: string | undefined;
}) {
  const pick = selection(view, props);
  const rows = items(view, props)
    .map((item) => ({
      item,
      start: Date.parse(String(item.values[props.start ?? "start"])),
      end: Date.parse(String(item.values[props.end ?? "end"])),
    }))
    .filter((t) => Number.isFinite(t.start) && t.end >= t.start);
  if (!rows.length) return <p className="mdoc-empty">暂无有效日期</p>;
  const from = rows.reduce((v, t) => Math.min(v, t.start), Infinity),
    to = rows.reduce((v, t) => Math.max(v, t.end), -Infinity),
    day = 86400000,
    duration = to - from + day;
  return (
    <div className="mdoc-scroll">
      <div className="mdoc-gantt">
        <div className="mdoc-between">
          <span>{new Date(from).toISOString().slice(0, 10)}</span>
          <span>{new Date(to).toISOString().slice(0, 10)}</span>
        </div>
        {rows.map(({ item, start, end }) => (
          <button
            type="button"
            key={item.id}
            data-highlight={focusRow === item.id ? "row" : undefined}
            onClick={() => pick.select(item)}
            data-selected={pick.active(item) || undefined}
          >
            <span>{display(item.values[props.label ?? "title"])}</span>
            <span>
              <i
                data-tone={status(item.values[props.status ?? "status"]).tone}
                style={{
                  left: (100 * (start - from)) / duration + "%",
                  width: (100 * (end - start + day)) / duration + "%",
                }}
              />
            </span>
          </button>
        ))}
      </div>
    </div>
  );
}

/** 展示架构、流程、依赖、时序、实体关系、甘特和思维导图。 */
export function Graph({
  id,
  view,
  props,
  focusRow,
}: {
  id: string;
  view: ReadingView;
  props: Props;
  focusRow: string | undefined;
}) {
  const marker = "arrow" + useId().replaceAll(":", "");
  const [zoom, setZoom] = useState(1),
    [local, select] = useState("");
  const scroll = useRef<HTMLDivElement>(null);
  const drag = useRef<{ x: number; y: number; left: number; top: number } | null>(null);
  const kind = props.kind ?? "architecture";
  const nodesById = view.nodes;
  const model = useMemo(() => {
    const children = nodesById[id]!.slots.default ?? [];
    const nodes: Shape[] = [],
      edges: Shape[] = [];
    for (const key of children) {
      const n = nodesById[key]!;
      (n.type === "Node" ? nodes : edges).push({ id: key, props: n.props });
    }
    return { ...layout(nodes, edges, kind, props.direction), edges };
  }, [nodesById, id, kind, props.direction]);
  if (kind === "gantt") return <Gantt props={props} view={view} focusRow={focusRow} />;
  const { width, height, groups, vertices, vertical, sequence, edges } = model;
  const tasks = view.doc.datasets[props["bind:status"] ?? ""]?.rows;
  const path = props["bind:select"];
  const selectedKey = path ? view.state[path.slice(5)] : local;
  const match = (item: Shape) => selectedKey === (item.props.taskId ?? item.id);
  const selected = [...vertices.values()].find(match);
  function choose(item: Shape) {
    const key = match(item) ? "" : (item.props.taskId ?? item.id);
    if (path) view.select(path, key);
    else select(key);
  }
  const arrow = `url(#${marker})`;
  return (
    <figure className="mdoc-graph">
      <div className="mdoc-between">
        {props.title ? <h3>{props.title}</h3> : <span />}
        <div className="mdoc-zoom">
          <button
            type="button"
            aria-label="缩小"
            disabled={zoom <= 0.5}
            onClick={() => setZoom(Math.max(0.5, zoom - 0.25))}
          >
            −
          </button>
          <button
            type="button"
            aria-label="还原缩放"
            onClick={() => {
              setZoom(1);
              scroll.current?.scrollTo(0, 0);
            }}
          >
            {Math.round(zoom * 100)}%
          </button>
          <button
            type="button"
            aria-label="放大"
            disabled={zoom >= 3}
            onClick={() => setZoom(Math.min(3, zoom + 0.25))}
          >
            +
          </button>
        </div>
      </div>
      <div
        className="mdoc-scroll mdoc-plot"
        ref={scroll}
        onPointerDown={(e) => {
          if (e.pointerType !== "mouse" || (e.target as Element).closest("[role=button]")) return;
          e.currentTarget.setPointerCapture(e.pointerId);
          drag.current = {
            x: e.clientX,
            y: e.clientY,
            left: e.currentTarget.scrollLeft,
            top: e.currentTarget.scrollTop,
          };
        }}
        onPointerMove={(e) => {
          if (drag.current)
            e.currentTarget.scrollTo(
              drag.current.left + drag.current.x - e.clientX,
              drag.current.top + drag.current.y - e.clientY,
            );
        }}
        onLostPointerCapture={() => {
          drag.current = null;
        }}
      >
        <svg
          viewBox={`0 0 ${width} ${height}`}
          style={{
            width: zoom * 100 + "%",
            minWidth: width * 0.78 * zoom,
            maxWidth: width * 1.45 * zoom,
          }}
          role="group"
          aria-label={props.title ?? "架构图"}
        >
          <defs>
            <marker
              id={marker}
              viewBox="0 0 8 8"
              refX="7"
              refY="4"
              markerWidth="6"
              markerHeight="6"
              orient="auto-start-reverse"
            >
              <path d="M0 0 L8 4 L0 8Z" fill="context-stroke" />
            </marker>
          </defs>
          {[...groups].map(([label, group]) => {
            const x = Math.min(...group.map((v) => v.x)) - 13,
              y = Math.min(...group.map((v) => v.y)) - 30;
            const w = Math.max(...group.map((v) => v.x + v.w)) - x + 13,
              h = Math.max(...group.map((v) => v.y + v.h)) - y + 13;
            return (
              <g key={label}>
                <rect x={x} y={y} rx="12" width={w} height={h} className="mdoc-zone" />
                <text x={x + 13} y={y + 20}>
                  {label}
                </text>
              </g>
            );
          })}
          {sequence &&
            [...vertices.values()].map((v) => (
              <line
                key={v.id}
                x1={v.x + v.w / 2}
                x2={v.x + v.w / 2}
                y1={v.y + v.h}
                y2={height - 12}
                stroke="var(--mdoc-faint)"
                strokeDasharray="5 4"
              />
            ))}
          {edges.map(({ id: key, props: edge }, i) => {
            const a = vertices.get(edge.from!)!,
              b = vertices.get(edge.to!)!;
            if (!a || !b) return null;
            const line = connector(a, b, vertical);
            const x = sequence ? (a.x + b.x + a.w) / 2 : line.x,
              y = sequence ? 130 + i * 52 : line.y;
            const route = sequence ? `M${a.x + a.w / 2} ${y} H${b.x + b.w / 2}` : line.path;
            const hot = match(a) || match(b);
            return (
              <g key={key}>
                <path
                  d={route}
                  stroke={hot ? "var(--mdoc-brand)" : "var(--mdoc-faint)"}
                  strokeWidth={hot ? 2 : 1.45}
                  fill="none"
                  strokeLinejoin="round"
                  markerEnd={arrow}
                  markerStart={edge.kind === "both" ? arrow : undefined}
                  strokeDasharray={edge.kind === "dashed" ? "5 4" : undefined}
                />
                {edge.label && (
                  <text className="mdoc-edge" textAnchor="middle" x={x} y={sequence ? y - 8 : y}>
                    {edge.label}
                  </text>
                )}
              </g>
            );
          })}
          {[...vertices.values()].map((v) => {
            const task = tasks?.[v.props.taskId ?? v.id];
            const meta = status(task?.values.status ?? v.props.status);
            const label = v.props.label ?? v.id;
            const mid = v.x + v.w / 2;
            const detail = v.props.detail?.split("|") ?? [];
            return (
              <g
                key={v.id}
                role="button"
                aria-pressed={match(v)}
                tabIndex={0}
                aria-label={label + (meta.text ? " " + meta.text : "")}
                data-tone={meta.tone}
                className="mdoc-vertex"
                data-highlight={focusRow && focusRow === v.props.taskId ? "vertex" : undefined}
                onKeyDown={(e) => {
                  if (e.key === "Enter" || e.key === " ") {
                    e.preventDefault();
                    choose(v);
                  }
                }}
                onClick={() => choose(v)}
              >
                <title>{[label, meta.text, v.props.detail].filter(Boolean).join(" ")}</title>
                <rect
                  x={v.x}
                  y={v.y}
                  width={v.w}
                  height={v.h}
                  rx={kind === "mindmap" ? v.h / 2 : 9}
                />
                <text
                  textAnchor="middle"
                  className="mdoc-node-name"
                  x={mid}
                  y={v.y + (kind === "er" || (meta.text && !sequence) ? 27 : v.h / 2 + 5)}
                >
                  {label.length > 14 ? label.slice(0, 13) + "…" : label}
                </text>
                {kind === "er"
                  ? detail.map((field, index) => (
                      <text key={field} x={v.x + 12} y={v.y + 52 + index * 18}>
                        {field}
                      </text>
                    ))
                  : meta.text &&
                    !sequence && (
                      <>
                        <circle cx={mid - 26} cy={v.y + 46} r={3.5} />
                        <text
                          className="mdoc-node-status"
                          x={mid + 6}
                          y={v.y + 51}
                          textAnchor="middle"
                        >
                          {meta.text}
                        </text>
                      </>
                    )}
              </g>
            );
          })}
        </svg>
      </div>
      {selected && (
        <figcaption>
          {selected.props.label ?? selected.id}
          {selected.props.detail ? " · " + selected.props.detail : ""}
          {selected.props.taskId && tasks?.[selected.props.taskId]?.values.title
            ? " · " + tasks[selected.props.taskId]!.values.title
            : ""}
        </figcaption>
      )}
    </figure>
  );
}
