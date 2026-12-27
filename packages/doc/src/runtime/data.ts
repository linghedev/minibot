/**
 * 阅读器和静态导出共用的显示值、选择事件和数据投影。每行都用业务 ID 标识，筛选与排序只改变阅读视图。
 */
import type { ReadingView } from "./view.ts";
import type { Columns, Scalar, Values } from "#schema/index";
import { summaryPlan, summarize } from "#model/summary";

/** 组件属性为纯文字，只有明确声明的插值才读取数据。 */
export type Props = Record<string, string>;

/** 投影后仍保留行 ID，可直接作为联动值。 */
export type Item = { id: string; values: Values };

/** 汇总后定位原始记录所在的分类，缺少记录时只标示组件，避免把行号当成分组 ID。 */
export function highlightedRow(
  rowId: string | undefined,
  raw: Item[],
  rows: Item[],
  plan?: { group: string; x: string },
) {
  if (!rowId || !plan) return rowId;
  const source = raw.find((item) => item.id === rowId);
  if (!source) return undefined;
  const category = source.values[plan.group] ?? null;
  return rows.find((item) => item.values[plan.x] === category)?.id;
}

/** 解析文本里的逗号分隔属性。 */
export function split(value?: string) {
  return (
    value
      ?.split(",")
      .map((t) => t.trim())
      .filter(Boolean) ?? []
  );
}

/** 明细表和汇总表共用列选择。窗口查询由宿主排序，内存汇总在分组后按汇总值排序。 */
export function tableData(props: Props, schema: Columns) {
  const summary = summaryPlan("Table", props, schema);
  const columns = props.columns
    ? split(props.columns)
    : summary
      ? [summary.x, ...summary.fields]
      : Object.keys(schema);
  function project(raw: Item[]) {
    if (!summary) return raw;
    const rows = summarize(
      summary,
      raw.map((item) => item.values),
    );
    if (props.sort) sortItems(rows, props.sort, props.descending === "true");
    return rows;
  }
  return { summary, columns, labels: split(props.labels), project };
}

/** 图表按系列顺序配对图例。数值横轴的散点图跳过没有横坐标的记录。 */
export function chartData(props: Props, schema: Columns, rows: Item[]) {
  const plan = summaryPlan("Chart", props, schema);
  const projected = plan
    ? summarize(
        plan,
        rows.map((item) => item.values),
      )
    : rows;
  const x = props.x!,
    kind = props.kind ?? "line",
    labels = split(props.labels);
  const scatter = kind === "scatter" && schema[plan?.group ?? x] === "number";
  const data = scatter ? projected.filter((item) => typeof item.values[x] === "number") : projected;
  const fields = split(props.y).map((name, i) => ({ name, i, label: labels[i] ?? name }));
  return { plan, x, kind, scatter, data, fields };
}

/** 指标与单位按列配对。期初值只用于首行；前后任一值缺失时，不把跨多期的差计入本期。 */
export function dashboardSeries(props: Props, chart: ReturnType<typeof chartData>) {
  const units = props.units?.split(","),
    targets = props.targets?.split(","),
    baseline = props.baseline?.split(",");
  return chart.fields.map((field) => {
    const { name, i } = field;
    const target = targets ? Number(targets[i]) : undefined;
    const initial = baseline ? Number(baseline[i]) : undefined;
    const unit = units?.[i]?.trim() ?? props.unit ?? "";
    const series = chart.data.map((item, index) => {
      const value = item.values[name];
      const last = index === 0 ? initial : chart.data[index - 1]!.values[name];
      const delta = typeof value === "number" && typeof last === "number" ? value - last : null;
      return { value, delta: delta !== null && Number.isFinite(delta) ? delta : null };
    });
    return { ...field, unit, target, series };
  });
}

/** 仅替换显式表达式。生成 Markdown 时只转义求值结果，保留作者写的标记。 */
export function interpolate(
  view: ReadingView,
  text: string,
  row?: Values,
  encode?: (value: string) => string,
) {
  return text.replace(/\{\{([^{}]+)\}\}/g, (_all, expr: string) => {
    const value = String(view.evaluate(expr, row) ?? "");
    return encode ? encode(value) : value;
  });
}

/** 指标的 digits 只限制最大小数位数，不补零。 */
export function metricValue(p: Props) {
  return p.digits !== undefined && Number.isFinite(Number(p.value))
    ? Number(p.value).toLocaleString("zh-CN", {
        maximumFractionDigits: Math.max(0, Math.min(10, Number(p.digits) || 0)),
      })
    : p.value || "—";
}

/** 将宿主记录的状态映射为固定的文案和色调。 */
export function status(value: Scalar | undefined) {
  const key = String(value ?? "");
  switch (key) {
    case "通过":
    case "已通过":
    case "passed":
    case "verified":
      return { text: "已通过", tone: "positive" };
    case "待复验":
    case "未通过":
      return { text: key, tone: "warning" };
    case "active":
    case "running":
    case "doing":
    case "in_progress":
    case "进行中":
      return { text: "进行中", tone: "active" };
    case "done":
    case "succeeded":
    case "完成":
    case "已完成":
      return { text: "已完成", tone: "positive" };
    case "failed":
    case "失败":
      return { text: "失败", tone: "negative" };
    case "blocked":
    case "阻塞":
      return { text: "阻塞", tone: "warning" };
    case "todo":
    case "pending":
    case "待处理":
      return { text: "待处理", tone: "muted" };
    default:
      return { text: key, tone: "normal" };
  }
}

/** 将视图路径和当前行路径解析为标量。 */
export function resolve(view: ReadingView, text: string, row?: Values) {
  if (text.startsWith("view.")) return view.state[text.slice(5)] ?? null;
  if (text.startsWith("row.")) return row?.[text.slice(4)] ?? null;
  return text;
}

/** 将固定值和视图值转换为目标列的类型，供内存与服务端查询使用。 */
export function conditions(view: ReadingView, props: Props, row?: Values): Values {
  const columns = view.doc.datasets[props.rows ?? ""]?.columns ?? {};
  const tests = Object.entries(props)
    .filter(([key]) => key.startsWith("filter:"))
    .map(([key, expr]) => ({ key: key.slice(7), value: resolve(view, expr, row) }))
    .filter((test) => test.value !== null && test.value !== "");
  return Object.fromEntries(
    tests.map(({ key, value }) => {
      const type = columns[key];
      if (type === "number" && Number.isFinite(Number(value))) return [key, Number(value)];
      if (type === "boolean" && ["true", "false"].includes(String(value)))
        return [key, String(value) === "true"];
      return [key, String(value)];
    }),
  );
}

/** 表格、重复器和图表使用同一份筛选结果。空字符串解除该列筛选。 */
export function items(view: ReadingView, props: Props, row?: Values): Item[] {
  const set = view.doc.datasets[props.rows ?? ""];
  if (!set) return [];
  const tests = Object.entries(conditions(view, props, row));
  const result: Item[] = [];
  for (const [id, record] of Object.entries(set.rows)) {
    const values: Values = { ...record.values, _id: id };
    if (tests.every(([key, value]) => values[key] === value)) result.push({ id, values });
  }
  if (props.sort) sortItems(result, props.sort, props.descending === "true");
  return result;
}

/** 只排序为当前组件准备的副本。 */
export function sortItems(rows: Item[], key: string, desc: boolean) {
  const sign = desc ? -1 : 1;
  rows.sort((a, b) => {
    const x = a.values[key],
      y = b.values[key];
    return (
      sign *
      (typeof x === "number" && typeof y === "number"
        ? x - y
        : String(x ?? "").localeCompare(String(y ?? ""), "zh-CN", { numeric: true }))
    );
  });
}

/** 文内按钮只更新读者的视图。先定位记录和指标，最后切换页面，避免新页面读到旧的选择。 */
export function navigate(view: ReadingView, props: Props) {
  for (const [key, value] of Object.entries(props)) {
    if (key.startsWith("set:")) view.select("view." + key.slice(4), value);
  }
  view.select(props["bind:value"]!, props.default!);
}

/** 图表和表格点击相同值可以取消选择。 */
export function selection(view: ReadingView, props: Props, defaultKey = "_id") {
  const path = props["bind:select"],
    key = props.selectBy ?? defaultKey;
  const selected = path ? resolve(view, path) : null;
  function active(item: Item) {
    return selected !== null && selected !== "" && item.values[key] === selected;
  }
  function select(item: Item) {
    if (path) view.select(path, active(item) ? null : (item.values[key] ?? null));
  }
  return { path, selected, active, select };
}

/** 数字以中文阅读习惯分组，空字段统一显示为长横。 */
export function display(value: Scalar | undefined) {
  if (value === null || value === undefined || value === "") return "—";
  if (typeof value === "boolean") return value ? "是" : "否";
  return typeof value === "number"
    ? value.toLocaleString("zh-CN", { maximumFractionDigits: 8 })
    : value;
}
