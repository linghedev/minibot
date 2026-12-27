/**
 * 工程图由可寻址的业务顶点和边组成。任务状态取自同一数据集，布局只依赖结构。
 * 平移使用滚动容器，键盘可逐个选择节点，触摸设备保留原生滚动。
 */
import { useId, useRef, useState } from "react";
import type { ReadingView } from "#runtime/view";
import { connector, layout } from "./layout.ts";
import type { Values } from "#schema/index";
import {
  diagram,
  measure,
  moduleRows,
  partitions,
  teamStructure,
  type Shape,
} from "#runtime/diagram";
import { hue, statusHue, NodeNote, Stage, Switches, useWidth } from "./visual.tsx";
import { Layers } from "./layers.tsx";
import { Team } from "./team.tsx";
import { Sequence } from "./sequence.tsx";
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

type Diagram = ReturnType<typeof diagram>;
type Interaction = {
  selected: Shape | undefined;
  choose: (node: Shape) => void;
  marked: (node: Shape) => boolean;
  color: (node: Shape) => string;
};

function taskKey(n: Shape) {
  return n.props.taskId ?? n.id;
}

function Modules({
  rows,
  selected,
  choose,
  marked,
  color,
}: Interaction & { rows: NonNullable<ReturnType<typeof moduleRows>> }) {
  return (
    <div className="mdoc-modules">
      {rows.map(({ id, title, members, links }, i) => (
        <div className="mdoc-module-row" key={id} data-color={hue(i, members[0]!.props.tone)}>
          <div className="mdoc-stage-label">
            <small>{String(i + 1).padStart(2, "0")}</small>
            {members[0]!.props.group && <span>{title}</span>}
          </div>
          <div className="mdoc-modules-body">
            <div className="mdoc-module-list">
              {members.map((item) => {
                const p = item.props,
                  amount = measure(p);
                const description = amount.text || p.detail || p.description;
                return (
                  <div key={item.id}>
                    <button
                      className="mdoc-module"
                      type="button"
                      data-color={color(item)}
                      data-highlight={marked(item) ? "vertex" : undefined}
                      onClick={() => choose(item)}
                      aria-pressed={selected?.id === item.id}
                    >
                      <span>
                        <strong>{p.label ?? item.id}</strong>
                        <Stage value={p.status} />
                      </span>
                      {description && <span className="mdoc-module-detail">{description}</span>}
                      {amount.fraction !== undefined && (
                        <span className="mdoc-meter">
                          <i style={{ width: 100 * amount.fraction + "%" }} />
                        </span>
                      )}
                    </button>
                  </div>
                );
              })}
            </div>
            {links.length > 0 && (
              <div className="mdoc-joins" aria-hidden="true">
                {links.map(({ edge, start, end }) => {
                  const p = edge.props;
                  const lit = marked(edge) || selected?.id === p.from || selected?.id === p.to;
                  return (
                    <div key={edge.id} data-lit={lit || undefined}>
                      <svg viewBox="0 0 100 36" preserveAspectRatio="none">
                        <path
                          d={`M${start} 0 C${start} 20 ${end} 14 ${end} 33`}
                          fill="none"
                          stroke="currentColor"
                          strokeWidth="1.5"
                          strokeDasharray={p.kind === "dashed" ? "5 4" : undefined}
                          vectorEffect="non-scaling-stroke"
                        />
                      </svg>
                      <i style={{ left: end + "%" }} />
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        </div>
      ))}
    </div>
  );
}

/** 架构图的多种读法共用选中的任务。时序和团队视图也可以通过它与其他组件联动。 */
export function Graph({
  id,
  view,
  props,
  focusRow,
  row,
  highlights,
}: {
  id: string;
  view: ReadingView;
  props: Props;
  focusRow: string | undefined;
  row: Values | undefined;
  highlights: readonly string[] | undefined;
}) {
  const [local, select] = useState("");
  const [mode, change] = useState<string>();
  const kind = props.kind ?? "architecture";
  if (kind === "gantt") return <Gantt props={props} view={view} focusRow={focusRow} />;
  const model = diagram(view, props, view.nodes[id]!.slots.default ?? [], row);
  const { nodes, edges } = model;
  if (!nodes.length) return <p className="mdoc-empty">暂无可见节点</p>;
  const groups = partitions(nodes);
  const colors = new Map(
    groups.flatMap((group, i) =>
      group.members.map(
        (n) => [n.id, hue(i, n.props.tone ?? group.members[0]?.props.tone)] as const,
      ),
    ),
  );

  const path = props["bind:select"];
  const selectedKey = path ? view.state[path.slice(5)] : local;
  const marked = (n: Shape) =>
    !!(highlights?.includes(n.id) || (focusRow && focusRow === taskKey(n)));
  const selected = nodes.find((n) => taskKey(n) === selectedKey) ?? nodes.find(marked);
  function choose(n: Shape) {
    const value = taskKey(n) === selectedKey ? "" : taskKey(n);
    if (path) view.select(path, value);
    else select(value);
  }
  const architecture = kind === "architecture";
  const canLayer = groups.length <= 16 && nodes.length <= 48;
  const options: Record<string, string> = { modules: "模块图" };
  if (canLayer) options.layers = "立体图";
  if (nodes.some((n) => status(n.props.status).tone !== "normal")) options.progress = "进度图";
  const desired = mode ?? props.variant ?? "modules";
  const current = architecture && Object.hasOwn(options, desired) ? desired : "modules";
  function color(n: Shape) {
    const base = colors.get(n.id)!;
    return current === "progress" ? statusHue(n, base) : base;
  }
  const interaction = { selected, choose, marked, color };
  const team = kind === "team" && teamStructure(nodes, edges);
  if (team) {
    for (const [i, member] of team.people.entries())
      colors.set(member.id, hue(i, member.props.tone));
    colors.set(team.hub.id, hue(2, team.hub.props.tone));
    if (team.report) colors.set(team.report.id, hue(2, team.report.props.tone));
  }
  const rows = architecture && !props.direction && moduleRows(groups, edges);
  const switches = architecture && Object.keys(options).length > 1;
  const sequence = kind === "sequence";
  return (
    <figure className="mdoc-graph" data-kind={kind}>
      {!sequence && (props.title || switches) && (
        <div className="mdoc-graph-heading">
          {props.title && <h3>{props.title}</h3>}
          {switches && (
            <Switches label="架构图视图" options={options} current={current} choose={change} />
          )}
        </div>
      )}
      {sequence ? (
        <Sequence props={props} model={model} view={view} {...interaction} />
      ) : team ? (
        <Team team={team} {...interaction} />
      ) : current === "layers" ? (
        <Layers groups={groups} {...interaction} />
      ) : rows ? (
        <Modules rows={rows} {...interaction} />
      ) : (
        <Plot props={props} model={model} {...interaction} />
      )}
      {selected && !sequence && (
        <NodeNote
          item={selected}
          person={Boolean(team && selected !== team.report)}
          color={color(selected)}
        />
      )}
    </figure>
  );
}

function clip(text: string, width: number) {
  let units = 0;
  for (const [i, char] of [...text].entries()) {
    units += char.charCodeAt(0) > 255 ? 1 : 0.56;
    if (units > width) return [...text].slice(0, i - 1).join("") + "…";
  }
  return text;
}

function Plot({
  model,
  props,
  choose,
  selected,
  marked,
  color,
}: Interaction & { model: Diagram; props: Props }) {
  const marker = "arrow" + useId().replaceAll(":", "");
  const [zoom, setZoom] = useState(1);
  const scroll = useRef<HTMLDivElement>(null);
  const drag = useRef<{ x: number; y: number; left: number; top: number } | null>(null);
  const kind = props.kind ?? "architecture";
  const { nodes, edges } = model;
  const available = useWidth(scroll);
  const { width, height, groups, vertices, vertical, compact } = layout(
    nodes,
    edges,
    kind,
    props.direction,
    available,
  );
  const arrow = `url(#${marker})`;
  return (
    <div className="mdoc-canvas" data-compact={compact || undefined}>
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
            minWidth: width * 0.86 * zoom,
            maxWidth: width * 1.22 * zoom,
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
              y = Math.min(...group.map((v) => v.y)) - 29;
            const w = Math.max(...group.map((v) => v.x + v.w)) - x + 13,
              h = Math.max(...group.map((v) => v.y + v.h)) - y + 13;
            const overlaps = [...vertices.values()].some(
              (v) =>
                v.props.group !== label &&
                v.x + v.w > x &&
                v.x < x + w &&
                v.y + v.h > y &&
                v.y < y + h,
            );
            if (overlaps) return null;
            return (
              <g key={label} data-color={color(group[0]!)}>
                <rect x={x} y={y} rx="13" width={w} height={h} className="mdoc-zone" />
                <text className="mdoc-zone-name" x={x + (compact ? 7 : 13)} y={y + 19}>
                  {clip(label, (w - 26) / 12)}
                </text>
              </g>
            );
          })}
          {edges.map((e) => {
            const { id, props: p } = e;
            const a = vertices.get(p.from!)!,
              b = vertices.get(p.to!)!;
            const line = connector(a, b, vertical);
            const hot = marked(e) || selected?.id === a.id || selected?.id === b.id;
            return (
              <g
                key={id}
                data-color={color(a)}
                className="mdoc-connection"
                data-lit={hot || undefined}
              >
                <title>{[p.label, p.time, p.detail].filter(Boolean).join(" · ")}</title>
                <path
                  d={line.path}
                  fill="none"
                  strokeLinejoin="round"
                  markerEnd={arrow}
                  markerStart={p.kind === "both" ? arrow : undefined}
                  strokeDasharray={p.kind === "dashed" || p.kind === "return" ? "5 4" : undefined}
                />
                {p.label && (
                  <text className="mdoc-edge" textAnchor="middle" x={line.x} y={line.y}>
                    {clip(p.label, line.room)}
                  </text>
                )}
              </g>
            );
          })}
          {[...vertices.values()].map((v) => {
            const p = v.props;
            const meta = status(p.status),
              label = p.label ?? v.id,
              mid = v.x + v.w / 2;
            const detail = p.detail?.split("|") ?? [];
            const amount = measure(p);
            const subtitle = [meta.text, amount.text].filter(Boolean).join(" · ") || p.detail;
            const info = [label, meta.text, amount.text, p.detail].filter(Boolean).join(" ");
            return (
              <g
                key={v.id}
                role="button"
                aria-pressed={selected?.id === v.id}
                tabIndex={0}
                aria-label={info}
                data-color={color(v)}
                data-tone={meta.tone}
                className="mdoc-vertex"
                data-highlight={marked(v) ? "vertex" : undefined}
                onKeyDown={(e) => {
                  if (e.key === "Enter" || e.key === " ") {
                    e.preventDefault();
                    choose(v);
                  }
                }}
                onClick={() => choose(v)}
              >
                <title>{info}</title>
                <rect
                  className="mdoc-vertex-box"
                  x={v.x}
                  y={v.y}
                  width={v.w}
                  height={v.h}
                  rx={kind === "mindmap" ? v.h / 2 : 12}
                />
                <text
                  textAnchor="middle"
                  className="mdoc-node-name"
                  x={mid}
                  y={v.y + (kind === "er" || subtitle ? 27 : v.h / 2 + 5)}
                >
                  {clip(label, compact ? (v.w - 9) / 11 : (v.w - 18) / 14)}
                </text>
                {kind === "er"
                  ? detail.map((field, index) => (
                      <text key={index} x={v.x + 12} y={v.y + 52 + index * 18}>
                        {clip(field, (v.w - 24) / 12)}
                      </text>
                    ))
                  : subtitle && (
                      <text className="mdoc-node-status" x={mid} y={v.y + 48} textAnchor="middle">
                        {clip(subtitle, compact ? (v.w - 8) / 10 : (v.w - 16) / 11.5)}
                      </text>
                    )}
                {kind !== "er" && amount.fraction !== undefined && (
                  <g className="mdoc-progress">
                    <rect x={v.x + 18} y={v.y + 55} width={v.w - 36} height={4} rx={2} />
                    <rect
                      x={v.x + 18}
                      y={v.y + 55}
                      width={(v.w - 36) * amount.fraction}
                      height={4}
                      rx={2}
                    />
                  </g>
                )}
              </g>
            );
          })}
        </svg>
      </div>
    </div>
  );
}
