/** 将一次完整读取与上次成功状态比较。这里只决定是否命中，不读取凭证、写库或唤醒模型。 */
import type { WatchRule } from "@minibot/protocol";
import { AppError } from "#core/errors.ts";
import { digest, type Fields, type SourceData } from "./data.ts";
import type { WatchSnapshot } from "./sources.repository.ts";

type Evaluation = { snapshot: WatchSnapshot; notice?: string | undefined };

function values(data: SourceData, field?: string) {
  if (!field)
    return [
      ...Object.values(data.fields),
      ...(data.items ?? []).flatMap((row) => Object.values(row.fields)),
    ];
  if (Object.hasOwn(data.fields, field)) return [data.fields[field]];
  const matches = data.items
    ?.filter((row) => Object.hasOwn(row.fields, field))
    .map((row) => row.fields[field]);
  if (!matches || (!matches.length && data.items?.length))
    throw new AppError("invalid", "找不到监控字段，请先读取来源，核对字段名称或记录编号。");
  return matches;
}

function numeric(data: SourceData, field: string) {
  const selected = values(data, field);
  const raw = selected[0];
  if (selected.length === 1 && (Object.hasOwn(data.fields, field) || data.items?.length === 1)) {
    if (typeof raw === "number") return raw;
    if (
      typeof raw === "string" &&
      /^[+-]?(?:\d+(?:\.\d*)?|\.\d+)$/.test(raw.trim()) &&
      Number.isFinite(Number(raw))
    )
      return Number(raw);
  }
  throw new AppError(
    "invalid",
    "监控字段需要一个明确的数字，请指定单条记录的数值字段或用 count 统计条目。",
  );
}

function reachedDrop(value: number, baseline: number, percent: number) {
  // 百分比和货币小数不一定能精确表示，阈值附近容许浮点舍入。降幅为 100% 时仍须降到零。
  const threshold = baseline * ((100 - percent) / 100);
  return value < baseline && value - threshold <= threshold * Number.EPSILON * 2;
}

function sorted(fields: Fields) {
  return Object.keys(fields)
    .toSorted()
    .map((key) => [key, fields[key]]);
}

function fingerprint(data: SourceData, field?: string) {
  if (field && Object.hasOwn(data.fields, field)) return digest(JSON.stringify(data.fields[field]));
  if (field) values(data, field);
  // 分页顺序和单元格的键顺序不属于业务变化。保留每个值对应的条目编号。
  const rows = (data.items ?? [])
    .map(({ id, fields }) =>
      JSON.stringify([
        id,
        field ? (Object.hasOwn(fields, field) ? fields[field] : null) : sorted(fields),
      ]),
    )
    .toSorted();
  return digest(JSON.stringify([field ? null : sorted(data.fields), rows]));
}

/** 首次成功不提醒。内容和新增按稳定编号或摘要比较，其余条件只在从未命中变成命中时提醒。 */
export function evaluateWatch(
  data: SourceData,
  condition: WatchRule["condition"],
  previous: WatchSnapshot | null,
): Evaluation {
  if (condition.kind === "changed") {
    const next = fingerprint(data, condition.field);
    const changed = previous && previous.digest !== next;
    return {
      snapshot: { digest: next },
      notice: changed ? (condition.field ? "指定字段已变化。" : "来源内容已变化。") : undefined,
    };
  }
  if (condition.kind === "added") {
    if (!data.items)
      throw new AppError("invalid", "只有条目列表可以监控新增，请改用内容变化或指定列表。");
    const ids = data.items.map((row) => digest(row.id)).toSorted();
    const before = new Set(previous?.ids);
    const added = ids.filter((id) => !before.has(id)).length;
    return {
      snapshot: { ids },
      notice:
        previous && added ? "新增 " + added + " 条，当前共 " + ids.length + " 条。" : undefined,
    };
  }
  if (condition.kind === "contains" || condition.kind === "equals") {
    const matched = values(data, condition.field).some(
      (value) =>
        value != null &&
        (condition.kind === "contains"
          ? String(value).includes(condition.text)
          : String(value) === condition.value),
    );
    const message =
      data.link.startsWith("https://github.com/") &&
      condition.field === "conclusion" &&
      condition.kind === "equals" &&
      condition.value === "failure"
        ? "PR 当前提交的检查失败。"
        : "来源已匹配指定文字。";
    return {
      snapshot: { matched },
      notice: previous && !previous.matched && matched ? message : undefined,
    };
  }
  const value = numeric(data, condition.field);
  const baseline = previous?.baseline ?? value;
  if (condition.kind === "drop" && baseline <= 0)
    throw new AppError("invalid", "计算降幅需要大于零的初始值，请核对字段或改用数值阈值。");
  const matched =
    condition.kind === "drop"
      ? reachedDrop(value, baseline, condition.percent)
      : condition.kind === "gte"
        ? value >= condition.value
        : value <= condition.value;
  const snapshot = { baseline, value, matched };
  if (!previous || previous.matched || !matched) return { snapshot };
  const target =
    condition.kind === "drop"
      ? "相对初始值 " + baseline + " 已下降至少 " + condition.percent + "%"
      : condition.kind === "gte"
        ? "已达到或超过 " + condition.value
        : "已降至或低于 " + condition.value;
  return {
    snapshot,
    notice:
      (condition.field === "count" ? "条目总数" : "监控数值") +
      "从 " +
      previous.value +
      " 变为 " +
      value +
      "，" +
      target +
      "。",
  };
}
