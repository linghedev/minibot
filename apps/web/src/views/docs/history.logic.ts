/**
 * 用所选版本和当次提交的旧值生成逐项对照。只读确实改过的节点和行，
 * 删除内容来自反向变更，定位则使用还在文档里的父节点或绑定组件。
 */
import {
  applyDelta,
  calculator,
  canonical,
  dependencies,
  expandTree,
  shareFields,
  type DocNode,
  type DocSnapshot,
  type Values,
} from "@minibot/doc";
import type { DocHighlight } from "@minibot/doc/react";
import type { DocRevision, RevisionInfo } from "@minibot/protocol/api";

/** 一条编辑记录对应一个可定位的修改。before 或 after 为空表示新增或删除。 */
export type RevisionEdit = {
  label: string;
  before: string | undefined;
  after: string | undefined;
  header?: "title" | "summary";
  highlight?: DocHighlight;
};

/** 连续的同一修改者在一分钟内收成一组。创建、留档、不同身份和断开的页各自保留。 */
export function revisionGroups(items: readonly RevisionInfo[]) {
  const groups: RevisionInfo[][] = [];
  for (const item of items) {
    const group = groups.at(-1);
    const last = group?.at(-1);
    if (
      group &&
      last &&
      last.seq === item.seq + 1 &&
      item.seq > 1 &&
      !last.published &&
      !item.published &&
      last.authorId === item.authorId &&
      last.author === item.author &&
      Math.floor(last.createdAt / 60_000) === Math.floor(item.createdAt / 60_000)
    )
      group.push(item);
    else groups.push([item]);
  }
  return groups;
}

function keys(a: object, b: object) {
  return new Set([...Object.keys(a), ...Object.keys(b)]);
}
const states: Record<string, string> = {
  active: "进行中",
  todo: "待处理",
  blocked: "已阻塞",
  done: "已完成",
  failed: "失败",
};
const labels: Record<string, string> = {
  status: "状态",
  title: "标题",
  text: "正文",
  label: "名称",
  owner: "负责人",
  value: "值",
  description: "说明",
  hint: "提示",
  remaining: "剩余数量",
  passed: "通过数",
  price: "单价",
  profit: "利润",
  income: "收入",
  cost: "成本",
  once: "执行次数",
  intent: "操作说明",
  disabled: "停用",
  enabled: "启用",
  target: "执行者",
  when: "执行条件",
  confirm: "确认提示",
  feedback: "结果提示",
  cooldown: "冷却时间",
  inputs: "参数",
  version: "版本",
  action: "操作",
  source: "组件模板",
  code: "组件代码",
  events: "事件",
  slots: "插槽",
  "bind:value": "值",
};
function value(key: string, data: unknown) {
  if (data === undefined) return undefined;
  if (data === null || data === "") return "空";
  if (typeof data === "boolean") return data ? "是" : "否";
  if (typeof data === "object") {
    if ("label" in data) return String(data.label);
    if ("description" in data && "version" in data)
      return data.description + " · " + String(data.version);
    if ("when" in data) return String(data.when);
    return Object.keys(data).join("、");
  }
  if (key === "status" && Object.hasOwn(states, String(data))) return states[String(data)];
  return String(data);
}
function definitionValues(key: string, before: unknown, after: unknown) {
  const first = value(key, before);
  const last = value(key, after);
  if (
    first !== last ||
    !before ||
    !after ||
    typeof before !== "object" ||
    typeof after !== "object"
  )
    return { before: first, after: last };
  const prior = Object.fromEntries(Object.entries(before));
  const current = Object.fromEntries(Object.entries(after));
  const changed = [...keys(prior, current)].filter(
    (field) => canonical(prior[field]) !== canonical(current[field]),
  );
  function display(object: Record<string, unknown>, side: "before" | "after") {
    return changed
      .map((field) => {
        const content = object[field];
        const label = labels[field] ?? field;
        if (content === undefined) return label + " 未设置";
        if (field === "code" || field === "source" || typeof content === "object")
          return label + (side === "before" ? "（原定义）" : "（已更新）");
        return label + " " + value(field, content);
      })
      .join(" · ");
  }
  return { before: display(prior, "before"), after: display(current, "after") };
}

const order = (node: DocNode) => Object.values(node.slots).flat().join("、") || "空";
const expression = /\{\{([^{}]+)\}\}/g;

function displayProps(doc: DocSnapshot) {
  const evaluate = calculator(doc, doc.initial);
  return (key: string, input?: string) => {
    if (!input) return input;
    const sourceText =
      key === "bind:value" && input.startsWith("calc.") ? "{{" + input + "}}" : input;
    const text = sourceText.replace(expression, (_, source: string) => {
      try {
        return String(evaluate(source) ?? "—");
      } catch {
        // 重复项的模板可能依赖某一行，历史摘要没有选定行。
        return "—";
      }
    });
    if (key !== "text") return text;
    return text
      .replace(/\*\*([^*]+)\*\*/g, "$1")
      .replace(/^#{1,6}\s+/gm, "")
      .replace(/\[([^\]]+)\]\([^)]+\)/g, "$1");
  };
}

function bindings(
  doc: DocSnapshot,
  entries: [string, DocNode][],
  from: ReturnType<typeof displayProps>,
  to: ReturnType<typeof displayProps>,
) {
  const targets = new Map<string, Set<string>>();
  for (const [id, { props }] of entries) {
    for (const [key, input] of Object.entries(props)) {
      const formulas = [...input.matchAll(expression)].map((match) => match[1]!);
      if (key === "bind:value" || key === "visible") formulas.push(input);
      for (const formula of formulas) {
        const reference = "{{" + formula + "}}";
        if (from(key, reference) === to(key, reference)) continue;
        try {
          for (const path of dependencies(doc, formula, true)) {
            const ids = targets.get(path) ?? new Set<string>();
            ids.add(id);
            targets.set(path, ids);
          }
        } catch {
          // 旧版本的组件属性也可能是普通文本，保留组件本身的对照。
        }
      }
    }
  }
  return targets;
}

function describe(node: DocNode | null | undefined, display: ReturnType<typeof displayProps>) {
  if (!node) return undefined;
  const p = node.props;
  return display("text", p.title || p.label || p.text || p.value) ?? node.type;
}

function changes(
  first?: Values,
  last?: Values,
  from?: ReturnType<typeof displayProps>,
  to?: ReturnType<typeof displayProps>,
  columns?: Record<string, string>,
) {
  const prior = first ?? {},
    current = last ?? {};
  const fields = [...keys(prior, current)].filter((key) => prior[key] !== current[key]);
  function summary(input?: Values, display?: ReturnType<typeof displayProps>) {
    if (!input) return undefined;
    return fields
      .map((key) => {
        const text = value(key, input[key]);
        const output = (display ? display(key, text) : text) ?? "未填写";
        return display && key === "text" && fields.length === 1
          ? output
          : (columns?.[key] ?? labels[key] ?? key) + " " + output;
      })
      .join(" · ");
  }
  return { fields, before: summary(first, from), after: summary(last, to) };
}

/** 一行内的字段合并展示。优先定位实际记录，其他读取同一数据集的组件也可显示高亮。 */
export function revisionEdits({ snapshot, inverse }: DocRevision): RevisionEdit[] {
  if (!inverse) return [];
  const result: RevisionEdit[] = [];
  const nodes = expandTree(snapshot);
  const entries = Object.entries(nodes);
  const columns = shareFields(snapshot, nodes);
  const previous = applyDelta(snapshot, inverse, snapshot.seq - 1);
  const from = displayProps(previous);
  const to = displayProps(snapshot);
  const targets = bindings(snapshot, entries, from, to);
  const manifest = inverse.manifest;
  if (manifest) {
    for (const header of ["title", "summary"] as const)
      if (manifest[header] !== snapshot[header])
        result.push({
          label: header === "title" ? "文档标题" : "文档摘要",
          header,
          before: manifest[header] || "空",
          after: snapshot[header] || "空",
        });
    const sections = {
      formulas: "公式",
      actions: "操作",
      components: "组件",
      rules: "自动化规则",
      initial: "默认筛选",
    };
    for (const field of Object.keys(sections) as (keyof typeof sections)[]) {
      const first = manifest[field],
        last = snapshot[field];
      for (const key of keys(first, last)) {
        if (canonical(first[key]) === canonical(last[key])) continue;
        const matches = entries
          .filter(
            ([, node]) =>
              node.type === key ||
              node.props.request === key ||
              Object.values(node.props).some(
                (v) => v.includes("calc." + key) || v.includes("view." + key),
              ),
          )
          .map(([id]) => id);
        result.push({
          label: sections[field] + " · " + key,
          ...definitionValues(key, first[key], last[key]),
          highlight: { nodes: matches },
        });
      }
    }
  }

  const parent = new Map<string, string>();
  for (const [id, node] of [...entries, ...Object.entries(inverse.nodes)])
    for (const child of Object.values(node?.slots ?? {}).flat()) parent.set(child, id);
  const target = (key: string) => {
    const seen = new Set<string>();
    let id: string | undefined = key;
    while (id && !seen.has(id)) {
      const node = nodes[id];
      if (node && !["Edge", "Node"].includes(node.type)) return [id];
      seen.add(id);
      id = parent.get(id);
    }
    return [];
  };
  for (const [id, old] of Object.entries(inverse.nodes)) {
    const now = snapshot.nodes[id];
    const first = describe(old, from),
      last = describe(now, to);
    const highlight = { nodes: target(id) };
    if (!old || !now || old.type !== now.type) {
      result.push({
        label: !old ? "添加内容" : !now ? "删除内容" : "替换内容",
        before: first,
        after: last,
        highlight,
      });
      continue;
    }
    const different = changes(old.props, now.props, from, to);
    if (different.fields.length)
      result.push({
        label: now.type === "Markdown" ? "修改正文" : "修改组件",
        before: different.before,
        after: different.after,
        highlight,
      });
    else if (canonical(old.slots) !== canonical(now.slots)) {
      result.push({ label: "调整布局", before: order(old), after: order(now), highlight });
    }
  }
  if (
    manifest &&
    canonical(manifest.roots) !== canonical(snapshot.roots) &&
    !Object.keys(inverse.nodes).length
  )
    result.push({
      label: "调整章节顺序",
      before: manifest.roots.join("、"),
      after: snapshot.roots.join("、"),
    });
  for (const datasetId of keys(inverse.datasets ?? {}, inverse.rows)) {
    const matching = entries.filter(
      ([, node]) => node.props.rows === datasetId || node.props["bind:status"] === datasetId,
    );
    const ids = matching
      .filter(([, n]) => ["Table", "Repeat", "FlowGraph", "Chart"].includes(n.type))
      .map(([id]) => id);
    const data = snapshot.datasets[datasetId];
    if (inverse.datasets?.[datasetId] !== undefined) {
      const old = inverse.datasets[datasetId];
      result.push({
        label: "数据集 · " + datasetId,
        before: old ? Object.keys(old.columns).join("、") : undefined,
        after: data ? Object.keys(data.columns).join("、") : undefined,
        highlight: { nodes: ids, datasetId },
      });
    }
    for (const [rowId, prior] of Object.entries(inverse.rows[datasetId] ?? {})) {
      const current = data?.rows[rowId];
      const { fields, before, after } = changes(
        prior?.values,
        current?.values,
        undefined,
        undefined,
        columns[datasetId]?.labels,
      );
      if (!fields.length && prior && current) continue;
      const affected = new Set(ids);
      for (const field of prior && current ? fields : [...fields, "_id"]) {
        for (const id of targets.get(datasetId + "." + field) ?? []) affected.add(id);
      }
      const row = current?.values ?? prior?.values;
      const item = row?.title ?? row?.name ?? row?.month ?? row?.item ?? rowId;
      const action = !prior ? "新增记录" : !current ? "删除记录" : "更新记录";
      result.push({
        label:
          fields.includes("title") || fields.includes("name")
            ? action
            : action + " · " + String(item),
        before,
        after,
        highlight: { nodes: [...affected], datasetId, rowId, fields },
      });
    }
  }
  return result;
}
