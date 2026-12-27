/**
 * 独立 SVG 图表。零线同时支持正负值，折线缺失值断开。可用键盘或触控选择维度，
 * 用同一个视图绑定驱动明细钻取，暂时隐藏系列只影响当前组件。
 */
import { useId, useState } from "react";
import type { ReadingView } from "#runtime/view";
import { summaryPlan, summarize } from "#model/summary";
import { display, highlightedRow, selection, split, type Props, type Item } from "./data.ts";

const color = (i: number) => `var(--mdoc-series-${i % 6})`;

function bounds(values: number[]) {
  const min = values.reduce((a, b) => Math.min(a, b), 0),
    max = values.reduce((a, b) => Math.max(a, b), 0);
  const rough = (max - min || 1) / 4;
  const pow = 10 ** Math.floor(Math.log10(rough));
  const step = ([1, 2, 2.5, 5, 10].find((n) => n * pow >= rough) ?? 10) * pow;
  const bottom = Math.floor(min / step) * step,
    top = Math.ceil(max / step) * step || (!min ? 1 : 0);
  return {
    bottom,
    top,
    ticks: Array.from(
      { length: Math.min(9, Math.round((top - bottom) / step) + 1) },
      (_, i) => bottom + i * step,
    ),
  };
}

/** 少量类别可使用扇区或环形图，负数不当作正数绘制。 */
function Pie({
  data,
  field,
  x,
  pick,
  kind,
  marked,
}: {
  data: Item[];
  field: string;
  x: string;
  pick: ReturnType<typeof selection>;
  kind: string;
  marked: string | undefined;
}) {
  const positive = data.filter((item) => Number(item.values[field]) > 0);
  const total = positive.reduce((sum, item) => sum + Number(item.values[field]), 0);
  const arcs: { item: Item; start: number; size: number; index: number }[] = [];
  let angle = 0;
  for (const [index, item] of positive.entries()) {
    const size = (Number(item.values[field]) / total) * 360;
    arcs.push({ item, start: angle, size, index });
    angle += size;
  }
  if (!total) return <p className="mdoc-empty">暂无正数数据</p>;
  return (
    <div className="mdoc-pie">
      <svg viewBox="0 0 220 220" role="img" aria-label="各分类占比">
        {arcs.map(({ item, index, start, size }) => (
          <circle
            key={item.id}
            transform={`rotate(${start - 90} 110 110)`}
            cx="110"
            cy="110"
            r={kind === "pie" ? 50 : 78}
            fill="none"
            stroke={color(index)}
            strokeWidth={kind === "pie" ? 100 : 41}
            pathLength="360"
            strokeDasharray={`${Math.max(0, size - (arcs.length === 1 ? 0 : 0.8))} 360`}
            opacity={
              marked
                ? marked === item.id
                  ? 1
                  : 0.38
                : pick.selected && !pick.active(item)
                  ? 0.38
                  : 1
            }
            onClick={() => pick.select(item)}
          >
            <title>{`${display(item.values[x])} · ${display(item.values[field])}`}</title>
          </circle>
        ))}
        {kind !== "pie" && (
          <text x={110} y={117} textAnchor="middle" className="mdoc-total">
            {display(total)}
          </text>
        )}
      </svg>
      <div>
        {arcs.map(({ item, index, size }) => (
          <button
            key={item.id}
            type="button"
            onClick={() => pick.select(item)}
            data-selected={pick.active(item) || undefined}
            data-highlight={item.id === marked ? "row" : undefined}
          >
            <i style={{ background: color(index) }} />
            {display(item.values[x])}
            <strong>{display(item.values[field])}</strong>
            <span>{(size / 3.6).toFixed(1)}%</span>
          </button>
        ))}
      </div>
    </div>
  );
}

/** 序列名取自 y，x 是默认钻取字段。显示缩放独立于原始数据。 */
export function Chart({
  view,
  props,
  rows,
  focusRow,
}: {
  view: ReadingView;
  props: Props;
  rows: Item[];
  focusRow: string | undefined;
}) {
  const [highlight, hover] = useState<string>(),
    [hidden, hide] = useState<string[]>([]);
  const prefix = useId().replaceAll(":", "_");
  const plan = summaryPlan("Chart", props, view.doc.datasets[props.rows!]!.columns);
  const projected = plan
    ? summarize(
        plan,
        rows.map((item) => item.values),
      )
    : rows;
  const x = props.x!,
    kind = props.kind ?? "line",
    labels = split(props.labels);
  const scatter =
    kind === "scatter" && view.doc.datasets[props.rows!]!.columns[plan?.group ?? x] === "number";
  const data = scatter ? projected.filter((item) => typeof item.values[x] === "number") : projected;
  const horizontal = scatter ? bounds(data.map((item) => Number(item.values[x]))) : undefined;
  const fields = split(props.y).map((name, i) => ({ name, i, label: labels[i] ?? name }));
  const active = fields.filter((f) => !hidden.includes(f.name));
  const pick = selection(view, props, x);
  const values = active.flatMap(({ name }) =>
    data.flatMap((item) => (typeof item.values[name] === "number" ? [item.values[name]] : [])),
  );
  const { bottom, top, ticks } = bounds(values);
  const left = 62,
    width = 700,
    height = 216,
    base = 18;
  const step = width / Math.max(1, data.length);
  const horizontalX = (value: number) =>
    horizontal
      ? left + width * ((value - horizontal.bottom) / (horizontal.top - horizontal.bottom || 1))
      : left;
  const X = (index: number) =>
      horizontal ? horizontalX(Number(data[index]!.values[x])) : left + step * (index + 0.5),
    Y = (n: number) => base + (height * (top - n)) / (top - bottom || 1);
  const marked = highlightedRow(focusRow, rows, data, plan);
  const current = data.find((item) => item.id === (highlight ?? marked)) ?? data.find(pick.active);
  const focusIndex = current ? data.indexOf(current) : -1;
  const slice = kind === "pie" || kind === "donut";
  function activate(item: Item) {
    return {
      role: "button",
      "aria-label": display(item.values[x]),
      "aria-pressed": pick.active(item),
      tabIndex: 0,
      onPointerEnter: () => hover(item.id),
      onFocus: () => hover(item.id),
      onBlur: () => hover(undefined),
      onClick: () => pick.select(item),
      onKeyDown: (event: React.KeyboardEvent<SVGElement>) => {
        if (event.key === "Enter" || event.key === " ") {
          event.preventDefault();
          pick.select(item);
        }
      },
    };
  }
  return (
    <section className="mdoc-chart">
      <div className="mdoc-between">
        {props.title && <h3>{props.title}</h3>}
        {!slice && (
          <div className="mdoc-legend">
            {fields.map(({ name, label, i }) => (
              <button
                type="button"
                key={name}
                aria-pressed={!hidden.includes(name)}
                onClick={() =>
                  hide((old) =>
                    old.includes(name)
                      ? old.filter((k) => k !== name)
                      : old.length + 1 < fields.length
                        ? [...old, name]
                        : old,
                  )
                }
              >
                <i style={{ background: color(i) }} />
                {label}
              </button>
            ))}
          </div>
        )}
      </div>
      {!data.length || !values.length ? (
        <p className="mdoc-empty">暂无可绘制的数据</p>
      ) : slice ? (
        <Pie data={data} field={fields[0]!.name} x={x} pick={pick} kind={kind} marked={marked} />
      ) : (
        <>
          <div
            className="mdoc-chart-readout"
            aria-live="polite"
            data-highlight={marked && current?.id === marked ? "row" : undefined}
          >
            {current ? (
              <>
                <b>{display(current.values[x])}</b>
                {active.map(({ name, label, i }) => (
                  <span key={name} style={{ color: color(i) }}>
                    {label} {display(current.values[name])}
                    {props.unit}
                  </span>
                ))}
              </>
            ) : props.unit ? (
              `单位 ${props.unit}`
            ) : null}
          </div>
          <div className="mdoc-scroll">
            <svg
              viewBox="0 0 780 277"
              aria-label={props.title ?? "数据走势"}
              role="group"
              onPointerLeave={() => hover(undefined)}
            >
              {ticks.map((t) => (
                <g key={t}>
                  <text x={left - 14} y={Y(t) + 4} textAnchor="end">
                    {new Intl.NumberFormat("zh-CN", {
                      notation: "compact",
                      maximumFractionDigits: 2,
                    }).format(t)}
                  </text>
                  <line
                    x1={left}
                    x2={left + width}
                    y1={Y(t)}
                    y2={Y(t)}
                    stroke="var(--mdoc-border)"
                    strokeDasharray={t === 0 ? undefined : "3 4"}
                  />
                </g>
              ))}
              {focusIndex >= 0 && (
                <line
                  x1={X(focusIndex)}
                  x2={X(focusIndex)}
                  y1={base}
                  y2={base + height}
                  stroke="var(--mdoc-muted)"
                  strokeDasharray="3 4"
                />
              )}
              {active.map(({ name, i }, order) => {
                const points = data.map((item, j) => ({
                  x: X(j),
                  y: item.values[name],
                  id: item.id,
                  j,
                }));
                const segments: string[] = [];
                let line = "",
                  first = 0,
                  last = 0;
                function finish() {
                  if (!line) return;
                  if (kind === "area") line += ` L${last} ${Y(0)} L${first} ${Y(0)} Z`;
                  segments.push(line);
                  line = "";
                }
                for (const point of points) {
                  if (typeof point.y !== "number") {
                    finish();
                    continue;
                  }
                  if (!line) first = point.x;
                  line += `${line ? "L" : "M"}${point.x} ${Y(point.y)} `;
                  last = point.x;
                }
                finish();
                const bar = Math.min(56, step * 0.72) / active.length;
                return (
                  <g key={name}>
                    <defs>
                      <linearGradient id={prefix + "a" + i} x1="0" x2="0" y1="0" y2="1">
                        <stop stopColor={color(i)} stopOpacity=".22" />
                        <stop offset="1" stopColor={color(i)} stopOpacity=".025" />
                      </linearGradient>
                    </defs>
                    {kind !== "bar" && kind !== "scatter" && (
                      <path
                        d={segments.join(" ")}
                        stroke={color(i)}
                        strokeWidth={2.4}
                        strokeLinejoin="round"
                        fill={kind === "area" ? `url(#${prefix}a${i})` : "none"}
                      />
                    )}
                    {points.map((point) =>
                      typeof point.y !== "number" ? null : kind === "bar" ? (
                        <rect
                          key={point.id}
                          x={point.x + bar * (order - active.length / 2)}
                          y={Math.min(Y(point.y), Y(0))}
                          width={bar * 0.9}
                          height={Math.abs(Y(point.y) - Y(0))}
                          rx={Math.min(4, bar * 0.12)}
                          fill={color(i)}
                          opacity={focusIndex < 0 || point.j === focusIndex ? 1 : 0.55}
                        />
                      ) : (
                        (kind === "scatter" || data.length < 40 || point.j === focusIndex) && (
                          <circle
                            key={point.id}
                            {...(horizontal && activate(data[point.j]!))}
                            r={point.j === focusIndex ? 5.5 : horizontal ? 4.5 : 3.5}
                            cx={point.x}
                            cy={Y(point.y)}
                            stroke="var(--mdoc-card)"
                            strokeWidth={1.5}
                            fill={color(i)}
                          />
                        )
                      ),
                    )}
                  </g>
                );
              })}
              {horizontal
                ? horizontal.ticks.map((tick) => (
                    <text key={tick} x={horizontalX(tick)} y={260} textAnchor="middle">
                      {display(tick)}
                    </text>
                  ))
                : data.map((item, index) => (
                    <g key={item.id}>
                      {index % Math.ceil(data.length / 12) === 0 && (
                        <text x={X(index)} y={260} textAnchor="middle">
                          {display(item.values[x]).slice(0, 9)}
                        </text>
                      )}
                      <rect
                        x={X(index) - step / 2}
                        y={base}
                        width={step}
                        height={height + 28}
                        fill="transparent"
                        {...activate(item)}
                      />
                    </g>
                  ))}
            </svg>
          </div>
        </>
      )}
    </section>
  );
}
