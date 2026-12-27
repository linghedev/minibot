/**
 * 数据集的列约束、投影、关联和聚合。默认只取一页；计算汇总时始终使用筛选后的全部记录。
 * 宿主可以在数据库内实现相同操作。只收到部分行时，不能把窗口当作整个数据集。
 */
import type { Columns, Dataset, DataQuery, DocRow, Scalar, Values } from "#schema/index";

/** 校验写入的字段，不在列定义中的名字不能默默写入。 */
export function checkValues(columns: Columns, values: Values) {
  for (const [key, value] of Object.entries(values)) {
    const kind = columns[key];
    if (!kind) throw new Error(`没有列 ${key}`);
    if (value === null) continue;
    if (
      kind === "date"
        ? typeof value !== "string" ||
          !/^\d{4}-\d{2}-\d{2}/.test(value) ||
          Number.isNaN(Date.parse(value))
        : typeof value !== (kind === "text" ? "string" : kind)
    )
      throw new Error(`列 ${key} 需要 ${kind} 类型的值`);
  }
}

/** 只保留指定列，缺失的字段保留为空值。 */
export function project(values: Values, columns: readonly string[]): Values {
  return Object.fromEntries(columns.map((k) => [k, values[k] ?? null]));
}

/** 计算指定列的汇总；没有数值时平均数、最大和最小值为空。 */
export function aggregate(
  kind: NonNullable<DataQuery["aggregate"]>,
  values: Scalar[],
): number | null {
  if (kind === "count") return values.length;
  const numbers = values.filter((n) => typeof n === "number");
  if (!numbers.length) return kind === "sum" ? 0 : null;
  if (kind === "min") return numbers.reduce((m, n) => Math.min(m, n));
  if (kind === "max") return numbers.reduce((m, n) => Math.max(m, n));
  const sum = numbers.reduce((s, n) => s + n, 0);
  return kind === "sum" ? sum : sum / numbers.length;
}

/** 只在拥有完整数据时执行本地查询。关联键指向目标记录的 id。 */
export function queryData(datasets: Record<string, Dataset>, query: DataQuery) {
  const {
    dataset,
    where,
    columns,
    join,
    sort,
    descending,
    field,
    group,
    offset = 0,
    limit = 50,
  } = query;
  const data = datasets[dataset];
  if (!data) throw new Error(`没有数据集 ${dataset}`);
  const entries = Object.entries(data.rows);
  if (data.window !== undefined || (data.total !== undefined && entries.length !== data.total))
    throw new Error("需要从宿主查询完整数据");
  const other = join && datasets[join.dataset];
  if (
    join &&
    (!other?.columns[join.field] ||
      !data.columns[join.on] ||
      data.columns[join.as] ||
      join.as === "_id")
  )
    throw new Error("关联列无效");
  if (
    other &&
    (other.window !== undefined ||
      (other.total !== undefined && Object.keys(other.rows).length !== other.total))
  )
    throw new Error("需要从宿主查询完整数据");
  const requested = [...(columns ?? []), ...Object.keys(where ?? {}), field, group, sort, join?.on];
  for (const key of requested)
    if (key && key !== "_id" && !data.columns[key] && key !== join?.as)
      throw new Error(`没有列 ${key}`);
  const search = query.search?.toLowerCase();
  const keys = columns ?? [...Object.keys(data.columns), ...(join ? [join.as] : [])];
  const rows: { id: string; version: number; values: Values }[] = [];
  for (const [id, row] of entries) {
    const values: Values = join
      ? {
          ...row.values,
          [join.as]: other?.rows[String(row.values[join.on])]?.values[join.field] ?? null,
        }
      : row.values;
    const get = (k: string) => (k === "_id" ? id : (values[k] ?? null));
    if (Object.entries(where ?? {}).some(([k, v]) => get(k) !== v)) continue;
    if (
      search &&
      !keys.some((key) =>
        String(get(key) ?? "")
          .toLowerCase()
          .includes(search),
      )
    )
      continue;
    rows.push({ id, version: row.version, values });
  }
  if (sort)
    rows.sort((a, b) => {
      const x = sort === "_id" ? a.id : (a.values[sort] ?? ""),
        y = sort === "_id" ? b.id : (b.values[sort] ?? "");
      const diff =
        typeof x === "number" && typeof y === "number"
          ? x - y
          : String(x).localeCompare(String(y), "zh-CN", { numeric: true });
      return (descending ? -diff : diff) || a.id.localeCompare(b.id);
    });
  if (query.aggregate) {
    if (!field && query.aggregate !== "count") throw new Error("请指定汇总列 field");
    const groups = new Map<Scalar, Scalar[]>();
    if (!group) groups.set(null, []);
    for (const row of rows) {
      const key = group === "_id" ? row.id : group ? (row.values[group] ?? null) : null;
      const values = groups.get(key) ?? [];
      values.push(field ? (row.values[field] ?? null) : 1);
      groups.set(key, values);
    }
    return {
      total: groups.size,
      groups: [...groups]
        .slice(offset, offset + limit)
        .map(([key, values]) => ({ key, value: aggregate(query.aggregate!, values) })),
    };
  }
  return {
    total: rows.length,
    rows: rows
      .slice(offset, offset + limit)
      .map((r) => (columns ? { ...r, values: project({ ...r.values, _id: r.id }, columns) } : r)),
    next: offset + limit < rows.length ? offset + limit : undefined,
  };
}

/** 按 id 创建带初始版本的行，未显式声明类型时以首个非空值推断。 */
export function makeDataset(
  rows: Record<string, Values>,
  columns?: Columns,
  source?: string,
): Dataset {
  const shape: Columns = { ...columns };
  const records: Record<string, DocRow> = {};
  for (const [id, values] of Object.entries(rows)) {
    if (!columns)
      for (const [k, v] of Object.entries(values)) {
        if (v !== null && !shape[k])
          shape[k] = typeof v === "number" ? "number" : typeof v === "boolean" ? "boolean" : "text";
      }
    records[id] = { version: 1, values };
  }
  for (const row of Object.values(records)) {
    if (!columns) for (const k of Object.keys(row.values)) shape[k] ??= "text";
    checkValues(shape, row.values);
  }
  if ("_id" in shape) throw new Error("_id 是保留的行标识");
  return { columns: shape, rows: records, ...(source && { source }) };
}
