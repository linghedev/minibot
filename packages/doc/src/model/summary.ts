/**
 * 分组表格、图表和只读分享使用同一套分组与汇总，聚合结果不继承明细行的 ID。
 * 汇总字段在编译时固定，展示和投影都不猜测业务列的类型。
 */
import type { Columns, DataQuery, Scalar, Values } from "#schema/index";
import { aggregate } from "./query.ts";

const split = (text?: string) =>
  text
    ?.split(",")
    .map((s) => s.trim())
    .filter(Boolean) ?? [];
type Summary = {
  group: string;
  x: string;
  fields: string[];
  kind: NonNullable<DataQuery["aggregate"]>;
};

/** x 表示输出分组列，默认按数值列求和。指定了汇总选项时必须同时指定分组列。 */
export function summaryPlan(
  type: string,
  p: Record<string, string>,
  columns: Columns,
): Summary | undefined {
  if (type !== "Chart" && type !== "Table") return;
  if (!p.group) {
    if (p.aggregate || p.field) throw new Error("汇总需要指定 group 分组列");
    return;
  }
  const group = p.group;
  const x = type === "Chart" ? p.x! : group;
  const kind = p.aggregate ?? "sum";
  if (!["sum", "avg", "min", "max", "count"].includes(kind)) throw new Error("汇总方法不支持");
  if (!columns[group] || !columns[x]) throw new Error("分组应使用已有的数据列");
  const selected = split(p.columns).filter((name) => name !== group);
  const fields =
    type === "Chart"
      ? split(p.y)
      : p.field
        ? [p.field]
        : selected.length
          ? selected
          : Object.keys(columns).filter((key) => key !== group && columns[key] === "number");
  if (
    !fields.length ||
    fields.some((k) => !columns[k] || k === x || (kind !== "count" && columns[k] !== "number"))
  )
    throw new Error("分组汇总需要独立的数值列");
  for (const key of [...selected, p.sort, p.selectBy])
    if (key && key !== x && !fields.includes(key)) throw new Error("分组后只能引用分组列或汇总列");
  return { group, x, fields, kind: kind as Summary["kind"] };
}

/** 筛选在分组前完成，空值组成独立组。输出仅包含授权的分组列和汇总结果。 */
export function summarize(plan: Summary, rows: Iterable<Values>) {
  const bins = new Map<Scalar, Values[]>();
  for (const row of rows) {
    const key = row[plan.group] ?? null;
    const bin = bins.get(key) ?? [];
    bin.push(row);
    bins.set(key, bin);
  }
  return [...bins].map(([key, bin], i) => {
    const values: Values = { [plan.x]: key };
    for (const field of plan.fields)
      values[field] = aggregate(
        plan.kind,
        bin.map((r) => r[field] ?? null),
      );
    return { id: "group" + (i + 1), values };
  });
}
