/**
 * 外部阅读只发送所选组件需要的数据。固定条件在服务端过滤；分享统计图只发送聚合值，
 * 多个组件引用相同数据源但范围不同时，各自获得独立的只读投影。
 */
import {
  summaryPlan,
  summarize,
  project,
  shareFields,
  type Dataset,
  type DocSnapshot,
  type DocNode,
} from "@minibot/doc";
import { AppError } from "#core/errors.ts";

const list = (text?: string) =>
  text
    ?.split(",")
    .map((k) => k.trim())
    .filter(Boolean) ?? [];

function grouped(data: Dataset, plan: NonNullable<ReturnType<typeof summaryPlan>>): Dataset {
  const columns = { [plan.x]: data.columns[plan.group]! };
  for (const key of plan.fields) columns[key] = "number";
  const rows = summarize(
    plan,
    Object.values(data.rows).map((row) => row.values),
  );
  return {
    columns,
    rows: Object.fromEntries(rows.map(({ id, values }) => [id, { version: 1, values }])),
  };
}

/** 投影不携带原数据源 ID、隐藏列、原始公式、授权之外的任务或筛选掉的行。 */
export function visibleData(
  doc: DocSnapshot,
  nodes: Record<string, DocNode>,
  columns: Record<string, string[]>,
) {
  const output: Record<string, Dataset> = {};
  const processed = new Map<string, string>();
  let serial = 0;
  for (const node of Object.values(nodes)) {
    const p = node.props,
      type = node.type;
    const name = p.rows || p["bind:status"];
    if (!name) continue;
    const source = doc.datasets[name];
    if (!source || !columns[name] || columns[name].some((k) => !source.columns[k]))
      throw new AppError("gone", "分享的数据源已变化，请联系分享者");
    const visible = shareFields(doc, nodes, [node])[name];
    if (!visible) throw new AppError("gone", "组件的数据绑定已变化");
    const fields = visible.keys.filter((key) => columns[name]!.includes(key));
    if (visible.required.some((key) => !fields.includes(key)))
      throw new AppError("gone", "组件需要重新授权");
    const filters: Record<string, string> = {};
    for (const [key, value] of Object.entries(p)) {
      if (!key.startsWith("filter:")) continue;
      const column = key.slice(7);
      if (!value.startsWith("view.") && !value.startsWith("row.")) {
        if (value) filters[column] = value;
        delete p[key];
      } else if (!fields.includes(column)) delete p[key];
    }
    const summary = summaryPlan(type, p, source.columns);
    if (type === "Table") {
      const keys = p.columns
        ? list(p.columns)
        : summary
          ? [summary.x, ...summary.fields]
          : Object.keys(source.columns);
      const allowed = keys.filter((key) => fields.includes(key));
      if (!allowed.length) throw new AppError("invalid", "需要为表格保留至少一列");
      const labels = list(p.labels);
      if (labels.length)
        p.labels = allowed.map((key) => labels[keys.indexOf(key)] ?? key).join(",");
      p.columns = allowed.join(",");
    }
    const tasks =
      type === "FlowGraph" && p["bind:status"]
        ? new Set(
            (node.slots.default ?? []).flatMap((key) => {
              const child = nodes[key];
              return child?.type === "Node" ? [child.props.taskId ?? key] : [];
            }),
          )
        : undefined;
    const signature = JSON.stringify([
      name,
      fields,
      filters,
      tasks ? [...tasks] : null,
      type === "Field" ? p.column : null,
      summary ? p : null,
    ]);
    let alias = processed.get(signature);
    if (!alias) {
      alias = name;
      if (output[name])
        do {
          alias = "slice_" + ++serial;
        } while (doc.datasets[alias] || output[alias]);
      const data: Dataset = {
        columns: Object.fromEntries(fields.map((key) => [key, source.columns[key]!])),
        rows: {},
      };
      const choices = new Set<string>();
      for (const [key, row] of Object.entries(source.rows)) {
        if (tasks && !tasks.has(key)) continue;
        if (
          !Object.entries(filters).every(
            ([k, v]) => String(k === "_id" ? key : row.values[k]) === v,
          )
        )
          continue;
        if (type === "Field" && p.column) {
          const item = String(row.values[p.column] ?? "");
          if (choices.has(item)) continue;
          choices.add(item);
          data.rows["choice" + choices.size] = { values: project(row.values, fields), version: 1 };
        } else data.rows[key] = { version: row.version, values: project(row.values, fields) };
      }
      if (
        summary &&
        Object.keys(p).some((k) => k.startsWith("filter:") && k !== "filter:" + summary.group)
      )
        throw new AppError("invalid", "分享按其他列动态筛选的分组前，请先提供汇总数据集");
      output[alias] = summary ? grouped(data, summary) : data;
      processed.set(signature, alias);
    }
    if (summary) {
      const filter = p["filter:" + summary.group];
      if (filter) {
        delete p["filter:" + summary.group];
        p["filter:" + summary.x] = filter;
      }
      if (type === "Table" && p["bind:select"]) p.selectBy ??= summary.x;
      delete p.group;
      delete p.aggregate;
      delete p.field;
    }
    if (p.rows) p.rows = alias;
    else p["bind:status"] = alias;
  }
  return output;
}
