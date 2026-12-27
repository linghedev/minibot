/**
 * 模板保留排版、声明和列约束，引用宿主的身份与数据全部重新绑定。
 * 升级按声明和节点做三方比较，只采纳没有本地冲突的选项。
 */
import type { Dataset, DocSnapshot, Values } from "#schema/index";
import { canonical, diffDocs, applyDelta, reversion } from "./change.ts";

/** 提炼模板不复制原文档的记录、视图值、数据源 ID、执行者、规则开关和版本游标。 */
export function asTemplate(doc: DocSnapshot) {
  const clean = structuredClone(doc);
  clean.docId = "template";
  clean.seq = 1;
  clean.initial = {};
  for (const row of Object.values(clean.datasets)) {
    delete row.source;
    delete row.total;
    delete row.window;
    row.rows = {};
  }
  for (const action of Object.values(clean.actions)) action.target = "maintainer";
  for (const rule of Object.values(clean.rules)) rule.enabled = false;
  for (const node of Object.values(clean.nodes)) node.version = 1;
  return clean;
}

/** 参数按视图字段、动作名、数据别名分别提供。已有文档也能作为输入。 */
export function instantiate(
  doc: DocSnapshot,
  id: string,
  settings: {
    title: string;
    values?: Values | undefined;
    roles?: Record<string, string> | undefined;
    datasets?: Record<string, Dataset> | undefined;
  },
) {
  const result = asTemplate(doc);
  result.docId = id;
  result.title = settings.title;
  result.initial = settings.values ?? {};
  for (const [key, target] of Object.entries(settings.roles ?? {})) {
    const action = result.actions[key];
    if (!action) throw new Error(`模板没有动作 ${key}`);
    action.target = target;
  }
  for (const [key, data] of Object.entries(settings.datasets ?? {})) {
    const schema = result.datasets[key];
    if (!schema) throw new Error(`模板没有数据集 ${key}`);
    for (const [field, type] of Object.entries(schema.columns))
      if (data.columns[field] !== type) throw new Error(`模板要求 ${key}.${field} 为 ${type}`);
    result.datasets[key] = data;
  }
  return result;
}

/** 展示可选择的变更和冲突。调用者对选定的结果做整体验证后才能一次性保存。 */
export function upgradeTemplate(
  local: DocSnapshot,
  base: DocSnapshot,
  update: DocSnapshot,
  selected?: string[],
) {
  const before = asTemplate(base),
    after = asTemplate(update),
    current = asTemplate(local),
    next = structuredClone(local);
  const changes: string[] = [],
    conflicts: string[] = [];
  function take(key: string, original: unknown, target: unknown, actual: unknown) {
    if (canonical(original) === canonical(target) || canonical(actual) === canonical(target))
      return false;
    if (canonical(actual) !== canonical(original)) {
      conflicts.push(key);
      return false;
    }
    changes.push(key);
    return !selected || selected.includes(key);
  }
  for (const part of ["nodes", "formulas", "components", "actions", "rules", "datasets"] as const) {
    const dest: Record<string, unknown> = next[part];
    for (const id of new Set([...Object.keys(before[part]), ...Object.keys(after[part])])) {
      const key = part + "." + id,
        value = after[part][id];
      if (part === "datasets" && local.datasets[id]) {
        const existing = local.datasets[id]!,
          desired = after.datasets[id];
        if (
          canonical(before.datasets[id]) === canonical(desired) ||
          canonical(current.datasets[id]) === canonical(desired)
        )
          continue;
        if (
          existing.source ||
          !desired ||
          Object.entries(existing.columns).some(([name, type]) => desired.columns[name] !== type)
        ) {
          conflicts.push(key);
          continue;
        }
      }
      if (!take(key, before[part][id], value, current[part][id])) continue;
      if (!value) delete dest[id];
      else if (part === "datasets")
        dest[id] = { ...after.datasets[id], rows: local.datasets[id]?.rows ?? {} };
      else if (part === "actions")
        dest[id] = { ...after.actions[id], target: local.actions[id]?.target ?? "maintainer" };
      else if (part === "rules")
        dest[id] = { ...after.rules[id], enabled: local.rules[id]?.enabled ?? false };
      else dest[id] = value;
    }
  }
  if (take("roots", before.roots, after.roots, current.roots)) next.roots = after.roots;
  if (take("summary", before.summary, after.summary, current.summary)) next.summary = after.summary;
  const delta = reversion(local, diffDocs(local, next));
  return { changes, conflicts, delta, snapshot: applyDelta(local, delta) };
}
