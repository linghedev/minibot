/**
 * 组件共用的显示值、选择事件和数据投影。每行都用业务 ID 标识，筛选与排序只改变阅读视图。
 */
import type { ReadingView } from "#runtime/view";
import type { Scalar, Values } from "#schema/index";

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

/** 将宿主记录的状态映射为固定的文案和色调。 */
export function status(value: Scalar | undefined) {
  const key = String(value ?? "");
  switch (key) {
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
