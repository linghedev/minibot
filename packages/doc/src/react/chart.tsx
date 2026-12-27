/**
 * 独立 SVG 图表。零线同时支持正负值，折线缺失值断开。可用键盘或触控选择维度，
 * 用同一个视图绑定驱动明细钻取，暂时隐藏系列只影响当前组件。
 */
import { useId, useMemo, useRef, useState } from "react";
import type { ReadingView } from "#runtime/view";
import {
  chartData,
  dashboardSeries,
  display,
  highlightedRow,
  selection,
  type Props,
  type Item,
} from "#runtime/data";

import { hue, Switches, useWidth } from "./visual.tsx";

const metricColor = (index: number) => hue([0, 2, 1][index] ?? index);
const color = (i: number) => `var(--mdoc-series-${i % 6})`;

type Metric = ReturnType<typeof dashboardSeries>[number];

function Sparkline({ metric }: { metric: Metric }) {
  const points = metric.series;
  let min = Infinity,
    max = -Infinity;
  for (const { value } of points) {
    if (typeof value !== "number") continue;
    min = Math.min(min, value);
    max = Math.max(max, value);
  }
  if (!Number.isFinite(min) || points.length < 2) return null;
  const path = points.map(({ value }, i) => {
    if (typeof value !== "number") return "";
    const command = typeof points[i - 1]?.value === "number" ? "L" : "M";
    return (
      command +
      (100 * i) / (points.length - 1) +
      " " +
      (max === min ? 14 : 26 - (24 * (value - min)) / (max - min))
    );
  });
  return (
    <svg aria-hidden="true" viewBox="0 0 100 28" className="mdoc-spark">
      <path
        d={path.join(" ")}
        stroke="currentColor"
        strokeWidth="2.2"
        fill="none"
        strokeLinejoin="round"
        strokeLinecap="round"
      />
    </svg>
  );
}

function signed(n: number) {
  return (n > 0 ? "+" : "") + display(n);
}

function Metrics({
  metrics,
  active,
  choose,
}: {
  metrics: Metric[];
  active: Metric;
  choose: (name: string) => void;
}) {
  return (
    <div className="mdoc-metrics" role="group" aria-label="选择指标">
      {metrics.map((metric) => {
        const { name, label, i, series, unit, target } = metric;
        const last = series.at(-1);
        return (
          <button
            key={name}
            type="button"
            data-color={metricColor(i)}
            aria-pressed={active.name === name}
            onClick={() => choose(name)}
          >
            <span>{label}</span>
            <div>
              <strong>{display(last?.value)}</strong>
              {unit && <small>{unit}</small>}
              <Sparkline metric={metric} />
            </div>
            <span className="mdoc-metric-note">
              {last?.delta != null && <span>较上期 {signed(last.delta)}</span>}
              {target !== undefined && <span>目标 {display(target)}</span>}
            </span>
          </button>
        );
      })}
    </div>
  );
}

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
  const [localSeries, chooseSeries] = useState<string>();
  const [mode, switchMode] = useState("total");
  const container = useRef<HTMLElement>(null);
  const inner = Math.max(270, Math.min(900, useWidth(container)));
  const [localPoint, choosePoint] = useState<string>();
  const columns = view.doc.datasets[props.rows!]!.columns;
  const chart = useMemo(() => chartData(props, columns, rows), [columns, props, rows]);
  const { plan, x, scatter, fields } = chart;
  const metrics = useMemo(
    () => (props.variant === "dashboard" ? dashboardSeries(props, chart) : []),
    [props, chart],
  );
  const seriesPath = props["bind:series"];
  const selected = seriesPath ? view.state[seriesPath.slice(5)] : localSeries;
  const metric = metrics.find((m) => m.name === selected) ?? metrics[0];
  const incremental = Boolean(metric && mode === "delta" && props.baseline !== undefined);
  const kind = incremental ? "bar" : metric && !props.kind ? "area" : chart.kind;
  const data = chart.data;
  const unit = metric?.unit ?? props.unit;
  const pointValue = (item: Item, index: number, key: string) =>
    incremental ? metric!.series[index]!.delta : item.values[key];
  const seriesColor = (i: number) => (metric ? "var(--mdoc-accent)" : color(i));
  const horizontal = scatter ? bounds(data.map((item) => Number(item.values[x]))) : undefined;
  const active = metric ? [metric] : fields.filter((f) => !hidden.includes(f.name));
  const pick = selection(view, props, x);
  const values = active.flatMap(({ name }) =>
    data.flatMap((item, i) => {
      const amount = pointValue(item, i, name);
      return typeof amount === "number" ? [amount] : [];
    }),
  );
  const target = incremental ? undefined : metric?.target;
  const { bottom, top, ticks } = bounds(target === undefined ? values : [...values, target]);
  const left = inner < 460 ? 48 : 62,
    width = inner - left - 18,
    height = Math.max(165, Math.min(245, Math.round(width * 0.34))),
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
  const current =
    data.find((item) => item.id === (highlight ?? marked)) ??
    data.find((item) => (pick.path ? pick.active(item) : item.id === localPoint)) ??
    (metric ? data.at(-1) : undefined);
  const focusIndex = current ? data.indexOf(current) : -1;
  const slice = kind === "pie" || kind === "donut";
  function select(item: Item) {
    if (pick.path) pick.select(item);
    else choosePoint(item.id === localPoint ? undefined : item.id);
  }
  function activate(item: Item, index: number) {
    return {
      role: "button",
      "aria-label":
        display(item.values[x]) +
        (metric
          ? " " + metric.label + " " + display(pointValue(item, index, metric.name)) + metric.unit
          : ""),
      "aria-pressed": pick.path ? pick.active(item) : item.id === localPoint,
      tabIndex: 0,
      onPointerEnter: () => hover(item.id),
      onFocus: () => hover(item.id),
      onBlur: () => hover(undefined),
      onClick: () => select(item),
      onKeyDown: (event: React.KeyboardEvent<SVGElement>) => {
        if (event.key === "Enter" || event.key === " ") {
          event.preventDefault();
          select(item);
        }
      },
    };
  }
  return (
    <section
      ref={container}
      className="mdoc-chart"
      data-kind={props.variant}
      data-color={metric ? metricColor(metric.i) : undefined}
    >
      {metric && (
        <>
          {props.title && <h3>{props.title}</h3>}
          <Metrics
            metrics={metrics}
            active={metric}
            choose={(key) => (seriesPath ? view.select(seriesPath, key) : chooseSeries(key))}
          />
        </>
      )}
      <div className="mdoc-between">
        {metric ? (
          <h3>
            {metric.label}
            {incremental ? " · 新增" : " · 趋势"}
          </h3>
        ) : (
          props.title && <h3>{props.title}</h3>
        )}
        {metric && props.baseline !== undefined && (
          <Switches
            label="统计方式"
            options={{ total: "累计", delta: "新增" }}
            current={mode}
            choose={switchMode}
          />
        )}
        {!metric && !slice && (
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
                  <span key={name} style={{ color: metric ? "var(--mdoc-rich)" : color(i) }}>
                    {label} {display(pointValue(current, focusIndex, name))}
                    {unit}
                    {metric && metric.series[focusIndex]?.delta != null && (
                      <small>
                        {" "}
                        ·{" "}
                        {incremental
                          ? "累计 " + display(current.values[name])
                          : "较上期 " + signed(metric.series[focusIndex]!.delta!)}
                        {unit}
                      </small>
                    )}
                  </span>
                ))}
              </>
            ) : unit ? (
              `单位 ${unit}`
            ) : null}
          </div>
          <div className="mdoc-scroll mdoc-series">
            <svg
              viewBox={`0 0 ${inner} ${height + 61}`}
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
              {target !== undefined && (
                <g className="mdoc-target">
                  <line
                    x1={left}
                    x2={left + width}
                    y1={Y(target)}
                    y2={Y(target)}
                    stroke="var(--mdoc-accent)"
                    strokeDasharray="5 4"
                  />
                  <text textAnchor="start" x={left + 4} y={Y(target) - 6}>
                    目标 {display(target)}
                  </text>
                </g>
              )}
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
                  y: pointValue(item, j, name),
                  id: item.id,
                  j,
                }));
                const segments: string[] = [],
                  areas: string[] = [];
                let line = "",
                  first = 0,
                  last = 0;
                function finish() {
                  if (!line) return;
                  if (kind === "area") areas.push(line + ` L${last} ${Y(0)} L${first} ${Y(0)} Z`);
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
                        <stop stopColor={seriesColor(i)} stopOpacity=".22" />
                        <stop offset="1" stopColor={seriesColor(i)} stopOpacity=".025" />
                      </linearGradient>
                    </defs>
                    {kind === "area" && <path d={areas.join(" ")} fill={`url(#${prefix}a${i})`} />}
                    {kind !== "bar" && kind !== "scatter" && (
                      <path
                        d={segments.join(" ")}
                        stroke={seriesColor(i)}
                        strokeWidth={2.4}
                        strokeLinejoin="round"
                        fill="none"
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
                          fill={seriesColor(i)}
                          opacity={focusIndex < 0 || point.j === focusIndex ? 1 : 0.55}
                        />
                      ) : (
                        (kind === "scatter" || data.length < 40 || point.j === focusIndex) && (
                          <circle
                            key={point.id}
                            {...(horizontal && activate(data[point.j]!, point.j))}
                            r={point.j === focusIndex ? 5.5 : horizontal ? 4.5 : 3.5}
                            cx={point.x}
                            cy={Y(point.y)}
                            stroke="var(--mdoc-card)"
                            strokeWidth={1.5}
                            fill={seriesColor(i)}
                          />
                        )
                      ),
                    )}
                  </g>
                );
              })}
              {horizontal
                ? horizontal.ticks.map((tick) => (
                    <text key={tick} x={horizontalX(tick)} y={height + 44} textAnchor="middle">
                      {display(tick)}
                    </text>
                  ))
                : data.map((item, index) => (
                    <g key={item.id}>
                      {index %
                        Math.ceil(
                          data.length /
                            Math.max(
                              2,
                              Math.floor(
                                width /
                                  Math.min(110, Math.max(55, String(item.values[x]).length * 10)),
                              ),
                            ),
                        ) ===
                        0 && (
                        <text x={X(index)} y={height + 44} textAnchor="middle">
                          {display(item.values[x]).slice(0, 9)}
                        </text>
                      )}
                      <rect
                        x={X(index) - step / 2}
                        y={base}
                        width={step}
                        height={height + 28}
                        fill="transparent"
                        {...activate(item, index)}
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
