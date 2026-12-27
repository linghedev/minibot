/**
 * 链接只允许访问首次明确授权的节点、列、动作和数据源。先在服务端展开组合，
 * 再投影成独立阅读器能使用的普通节点。汇总值在服务端计算，不为一个数字暴露整列明细。
 */
import {
  calculator,
  commandBindings,
  dependencies,
  shareFields,
  validateStructure,
  expandTree,
  type DocNode,
  type DocSnapshot,
  type Values,
} from "@minibot/doc";
import { AppError } from "#core/errors.ts";
import type { ShareRecord } from "./shares.repository.ts";
import { visibleData } from "./projection-data.ts";
import { digest, validate } from "./validation.ts";

type Scope = ShareRecord["scope"];
type Options = {
  roots?: string[] | undefined;
  actions: string[];
  columns?: Record<string, string[]> | undefined;
};
const expired = () => new AppError("gone", "分享内容的范围已经变化，请联系分享者重新授权");

function selected(doc: DocSnapshot, roots: string[], actions: string[], allow?: Set<string>) {
  const all = expandTree(doc);
  const nodes: Record<string, DocNode> = {};
  const visited = new Set<string>();
  function visit(id: string) {
    if (!all[id] || visited.has(id)) throw expired();
    visited.add(id);
    const node = all[id]!;
    const slots = Object.fromEntries(
      Object.entries(node.slots).map(([key, items]) => [
        key,
        items.filter((item) => !allow || allow.has(item)),
      ]),
    );
    if (
      (node.type === "Form" || node.type === "Action") &&
      !actions.includes(node.props.request!)
    ) {
      nodes[id] = {
        type: "Value",
        version: node.version,
        props: {
          label:
            node.props.title ??
            node.props.label ??
            doc.actions[node.props.request!]?.label ??
            "操作",
          value: "仅供查看",
        },
        slots: {},
      };
      return;
    }
    const spec = doc.components[node.type];
    if (spec?.source)
      nodes[id] = { type: "Section", version: node.version, props: { variant: "contents" }, slots };
    else if (spec?.code)
      nodes[id] = {
        type: "Section",
        version: node.version,
        props: { description: spec.fallback },
        slots: { default: Object.values(slots).flat() },
      };
    else nodes[id] = { ...node, props: { ...node.props }, slots };
    for (const child of Object.values(slots).flat()) visit(child);
  }
  for (const id of roots) visit(id);
  // 单独分享章节时，移除指向未分享标签页的跳转，防止按钮泄露目标名称或点了无响应。
  const pages = new Map<string, string>();
  for (const [id, node] of Object.entries(all)) {
    if (node.type === "Tabs") for (const child of node.slots.default ?? []) pages.set(child, id);
  }
  for (const [id, node] of Object.entries(nodes)) {
    const p = node.props;
    if (node.type !== "Field" || p.type !== "button") continue;
    const target = p.default!,
      owner = pages.get(target);
    if (
      owner &&
      all[owner]!.props["bind:value"] === p["bind:value"] &&
      (!nodes[owner] || !nodes[target])
    )
      nodes[id] = {
        type: "Section",
        version: node.version,
        props: { variant: "contents" },
        slots: {},
      };
  }
  return nodes;
}

function limits(doc: DocSnapshot, nodes: Record<string, DocNode>, sources: Record<string, string>) {
  const formulas: Record<string, string> = {},
    datasets = new Set<string>(),
    fields = new Set<string>();
  function expression(source: string) {
    for (const name of dependencies(doc, source, true)) {
      const [scope, key] = name.split(".");
      if (scope === "calc") formulas[key!] = doc.formulas[key!]!;
      else if (scope === "view") fields.add(key!);
      else if (scope !== "row") datasets.add(scope!);
    }
  }
  const tree = Object.fromEntries(
    Object.entries(nodes).map(([id, node]) => {
      const { type, props, slots } = node;
      const bound: Record<string, string> = {};
      const references: string[] = [];
      for (const [key, value] of Object.entries(props)) {
        for (const m of value.matchAll(/\{\{([^{}]+)\}\}/g)) {
          expression(m[1]!);
          references.push(m[1]!);
        }
        if (key === "visible" || (type === "Value" && key === "bind:value")) expression(value);
        if (
          /^(bind|filter|param|on|set):/.test(key) ||
          [
            "rows",
            "request",
            "taskId",
            "visible",
            "name",
            "column",
            "columns",
            "group",
            "aggregate",
            "field",
            "selectBy",
            "sort",
            "kind",
            "x",
            "y",
            "start",
            "end",
          ].includes(key)
        ) {
          bound[key] = value;
          if (key.startsWith("set:")) fields.add(key.slice(4));
          if (value.startsWith("view.")) fields.add(value.slice(5));
        }
        if (key === "rows" || key === "bind:status") datasets.add(value);
      }
      return [id, { type, slots, bound, references: references.toSorted() }];
    }),
  );
  const identity = Object.fromEntries([...datasets].map((key) => [key, sources[key] ?? key]));
  return { structure: digest({ tree, formulas, sources: identity }), sources: identity, fields };
}

/** 创建时把组件、数据源、列和动作的最大范围固化。新增节点或字段不能扩大旧链接。 */
export function freezeScope(
  doc: DocSnapshot,
  options: Options,
  sources: Record<string, string>,
): Scope {
  const roots = options.roots ?? doc.roots;
  if (!roots.length || roots.some((id) => !doc.nodes[id]))
    throw new AppError("invalid", "请选择存在的文档节点");
  const nodes = validate(() => selected(doc, roots, options.actions));
  const visible = shareFields(doc, nodes);
  const columns = Object.fromEntries(
    Object.entries(visible).map(([name, info]) => [name, info.keys]),
  );
  for (const [name, keys] of Object.entries(options.columns ?? {})) {
    if (!columns[name] || keys.some((key) => !columns[name]!.includes(key)))
      throw new AppError("invalid", "不能分享选定节点以外的字段");
    if (!keys.length || visible[name]!.required.some((key) => !keys.includes(key)))
      throw new AppError("invalid", "请保留组件必需的字段，每张表至少一列");
    columns[name] = [...new Set(keys)];
  }
  const actions: Record<string, string> = {};
  for (const name of options.actions) {
    const action = doc.actions[name];
    if (
      !action ||
      action.disabled ||
      !Object.values(nodes).some(
        (node) => node.props.request === name && ["Action", "Form"].includes(node.type),
      )
    )
      throw new AppError("invalid", "该动作没有包含在分享范围内");
    actions[name] = digest(action);
  }
  const locked = limits(doc, nodes, sources);
  return {
    roots,
    nodes: Object.keys(nodes),
    columns,
    actions,
    structure: locked.structure,
    sources: locked.sources,
  };
}

/** 固定范围内允许更新文本和业务值。新结构、数据源切换或动作变化时拒绝越界访问。 */
export function projectShare(
  doc: DocSnapshot,
  scope: Scope,
  sources: Record<string, string>,
): DocSnapshot {
  const nodes = selected(doc, scope.roots, Object.keys(scope.actions), new Set(scope.nodes));
  const locked = limits(doc, nodes, sources);
  if (locked.structure !== scope.structure) throw expired();
  const datasets = visibleData(doc, nodes, scope.columns);
  const initial: Values = {},
    actions: DocSnapshot["actions"] = {};
  for (const key of limits(doc, nodes, sources).fields)
    if (Object.hasOwn(doc.initial, key)) initial[key] = doc.initial[key]!;
  const calc = calculator(doc);
  const commands = commandBindings({ ...doc, nodes, datasets, roots: scope.roots });
  let serial = 0;
  function display(expression: string) {
    const paths = dependencies(doc, expression, true);
    if (paths.some((k) => k.startsWith("view.") || k.startsWith("row."))) {
      if (paths.some((k) => !k.startsWith("view.") && !k.startsWith("row."))) throw expired();
      return "{{" + expression + "}}";
    }
    let key: string;
    do {
      key = "computed_" + ++serial;
    } while (locked.fields.has(key));
    initial[key] = calc(expression);
    return "{{view." + key + "}}";
  }
  for (const [id, node] of Object.entries(nodes)) {
    const { props, type } = node;
    if (type === "Action" || type === "Form") {
      const name = props.request!,
        original = doc.actions[name]!;
      const allowed = Object.hasOwn(scope.actions, name);
      if (allowed && scope.actions[name] !== digest(original)) throw expired();
      const binding = commands.get(id);
      if (!binding) throw expired();
      const inputs = { ...actions[name]?.inputs };
      for (const field of [...binding.fields, ...Object.keys(binding.params)])
        inputs[field] = original.inputs[field]!;
      actions[name] = {
        label: original.label,
        target: "maintainer",
        intent: "受限操作",
        disabled: !allowed,
        inputs,
        ...(original.once && { once: original.once }),
        ...(allowed && original.confirm && { confirm: original.confirm }),
      };
    }
    for (const [key, value] of Object.entries(props)) {
      if (key === "visible" || (type === "Value" && key === "bind:value"))
        props[key] = display(value).slice(2, -2);
      else props[key] = value.replace(/\{\{([^{}]+)\}\}/g, (_match, expr: string) => display(expr));
    }
  }
  const result: DocSnapshot = {
    docId: "shared",
    formatVersion: 1,
    title: doc.title,
    summary: "",
    seq: doc.seq,
    nodes,
    roots: scope.roots,
    datasets,
    formulas: {},
    components: {},
    actions,
    rules: {},
    initial,
  };
  validateStructure(result);
  return result;
}
