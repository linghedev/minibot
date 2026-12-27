/**
 * 写作入口把 Markdown 和组件声明编译成节点表。组件实例在校验和阅读时展开，
 * 数据库只保存调用处及版本锁，让升级和回退不改变业务数据。
 */
import {
  docInputSchema,
  keySchema,
  primitives,
  snapshotSchema,
  type ComponentSpec,
  type Dataset,
  type DocInput,
  type DocNode,
  type DocSnapshot,
} from "#schema/index";
import { vertexFields } from "#model/fields";
import { summaryPlan } from "#model/summary";
import { makeDataset, checkValues } from "#model/query";
import { commandBindings } from "#model/actions";
import { dependencies } from "#model/formulas";
import { parseSource } from "./parse.ts";
import { builtins } from "./library.ts";

const attrs: Record<string, string[]> = {
  Markdown: ["text"],
  Section: ["collapsed", "collapsible", "level", "tone", "headline", "kicker", "illustration"],
  Grid: ["columns"],
  Tabs: ["bind:value"],
  Value: ["value", "label", "hint", "unit", "tone", "digits", "format", "bind:value", "max"],
  Table: [
    "rows",
    "columns",
    "labels",
    "pageSize",
    "sort",
    "descending",
    "bind:select",
    "selectBy",
    "search",
    "group",
    "aggregate",
    "field",
  ],
  Repeat: ["rows", "limit", "bind:select", "selectBy", "sort", "descending", "status", "label"],
  Chart: [
    "rows",
    "kind",
    "baseline",
    "targets",
    "units",
    "bind:series",
    "x",
    "y",
    "labels",
    "unit",
    "bind:select",
    "selectBy",
    "group",
    "aggregate",
    "field",
    "sort",
    "descending",
  ],
  FlowGraph: [
    "bind:status",
    "bind:select",
    "bind:step",
    "direction",
    "kind",
    "rows",
    "start",
    "end",
    "label",
    "status",
    "group",
  ],
  Node: [
    "label",
    "taskId",
    "status",
    "group",
    "detail",
    "kind",
    "link",
    "x",
    "y",
    "value",
    "max",
    "unit",
    "owner",
    "tone",
  ],
  Edge: ["from", "to", "label", "kind", "detail", "time", "status"],
  Field: [
    "label",
    "bind:value",
    "name",
    "type",
    "options",
    "placeholder",
    "rows",
    "column",
    "default",
    "required",
    "min",
    "max",
  ],
  Form: ["request", "label"],
  Action: ["request", "label", "tone"],
};
const containers = new Set(["Section", "Grid", "Tabs", "Repeat", "Form", "FlowGraph"]);
const sharedProps = ["title", "variant", "description", "visible"];
const events = ["bind:select", "bind:value", "bind:series", "bind:step"];

/** 组件定义在发布前单独做结构检查，实例的输入和数据引用在安装时验证。 */
export function inspectComponent(spec: ComponentSpec) {
  if (!spec.source) return;
  const tree = parseSource(spec.source, [], true);
  const outlets = new Set<string>();
  for (const node of Object.values(tree.nodes)) {
    if (node.type === "Outlet") {
      const slot = node.props.name ?? "default";
      if (!spec.slots.includes(slot) || outlets.has(slot) || Object.keys(node.slots).length)
        throw new Error(`插槽 ${slot} 缺少声明或重复使用`);
      outlets.add(slot);
    }
    for (const value of Object.values(node.props))
      for (const match of value.matchAll(/\{\{props\.([^}]+)\}\}/g)) {
        if (!spec.inputs.includes(match[1]!)) throw new Error(`组件未声明输入 ${match[1]}`);
      }
  }
  return tree;
}

/** 校验树的唯一父节点、无环和最大深度，并返回指定根下的全部节点。 */
export function descendants(tree: Pick<DocSnapshot, "nodes" | "roots">, roots = tree.roots) {
  const visited = new Set<string>();
  function visit(id: string, depth: number) {
    if (depth > 32 || visited.size >= 3000) throw new Error("组件嵌套或数量超出限制");
    if (visited.has(id)) throw new Error(`节点 ${id} 重复或产生循环`);
    const node = tree.nodes[id];
    if (!node) throw new Error(`找不到节点 ${id}`);
    visited.add(id);
    for (const children of Object.values(node.slots))
      for (const child of children) visit(child, depth + 1);
  }
  for (const root of roots) visit(root, 0);
  return visited;
}

function checkTree(tree: Pick<DocSnapshot, "nodes" | "roots">) {
  if (!tree.roots.length || descendants(tree).size !== Object.keys(tree.nodes).length)
    throw new Error("存在孤立节点、空文档或循环引用");
}
type Structure = Pick<DocSnapshot, "nodes" | "roots" | "components">;

/** 只在写入时解析默认版本。读取旧快照不隐式升级组件。 */
export function lockComponents(doc: Structure) {
  const seen = new Set<string>();
  const stack = new Set<string>();
  const components = { ...doc.components };
  function resolve(name: string) {
    if (stack.has(name) || stack.size >= 16) throw new Error(`组件循环或嵌套过深 ${name}`);
    if (seen.has(name) || name === "Outlet" || Object.hasOwn(attrs, name)) return;
    const spec = components[name] ?? builtins[name];
    if (!spec) throw new Error(`没有组件 ${name}，请先安装或检查拼写`);
    components[name] = spec;
    seen.add(name);
    stack.add(name);
    const tree = inspectComponent(spec);
    if (tree) for (const child of Object.values(tree.nodes)) resolve(child.type);
    stack.delete(name);
  }
  for (const name of Object.keys(components)) {
    if (Object.hasOwn(attrs, name) || name === "Outlet" || name === "Slot")
      throw new Error(`不能重定义 ${name}`);
    resolve(name);
  }
  for (const node of Object.values(doc.nodes)) resolve(node.type);
  return components;
}

/** 生成短的实例内节点 ID。相同组件内重名的子节点不影响其他实例。 */
function localId(instance: string, key: string) {
  let hash = 2166136261;
  for (const c of instance + "." + key) hash = Math.imul(hash ^ c.charCodeAt(0), 16777619);
  return `v_${(hash >>> 0).toString(36)}_${key.slice(-32)}`;
}

/** 展开后的节点表只供阅读和校验。具名插槽仍引用原来节点，移动和更新保持其 ID。 */
export function expandTree(doc: Structure) {
  checkTree(doc);
  const nodes = { ...doc.nodes };
  const parsed = new Map<string, ReturnType<typeof inspectComponent>>();
  let count = Object.keys(nodes).length,
    total = 0;
  function expand(id: string, stack: string[]) {
    const node = nodes[id]!,
      { type, props, slots } = node;
    if (Object.hasOwn(attrs, type)) return;
    const spec = doc.components[type];
    if (!spec) throw new Error(`节点 ${id} 缺少组件 ${type}`);
    if (stack.includes(type) || stack.length >= 16) throw new Error(`组件 ${type} 循环引用`);
    for (const key of Object.keys(props)) {
      if (
        !spec.inputs.includes(key) &&
        key !== "rows" &&
        !(key.startsWith("on:") && spec.events.includes(key.slice(3)))
      )
        throw new Error(`${id} 未声明属性 ${key}`);
    }
    for (const slot of Object.keys(slots))
      if (!spec.slots.includes(slot)) throw new Error(`${id} 不接受插槽 ${slot}`);
    if (!spec.source) return;
    if (!parsed.has(type)) parsed.set(type, inspectComponent(spec));
    const tree = parsed.get(type)!;
    const ids = (keys: string[]) =>
      keys.flatMap((key) => {
        const child = tree.nodes[key]!;
        return child.type === "Outlet"
          ? (slots[child.props.name ?? "default"] ?? [])
          : [localId(id, key)];
      });
    nodes[id] = { ...node, slots: { default: ids(tree.roots) } };
    for (const [key, child] of Object.entries(tree.nodes)) {
      if (child.type === "Outlet") continue;
      const virtual = localId(id, key);
      if (nodes[virtual] || ++count > 3000) throw new Error(`${id} 展开后节点过多或标识重复`);
      const values: Record<string, string> = {};
      for (const [k, v] of Object.entries(child.props)) {
        let value = v.replace(/\{\{props\.([^}]+)\}\}/g, (_all, name: string) => props[name] ?? "");
        if (total + value.length > 1_500_000) throw new Error("组件展开后的内容过长");
        total += value.length;
        if (child.type === "Edge" && (k === "from" || k === "to")) value = localId(id, value);
        if (value || !v.includes("{{props.")) values[k] = value;
      }
      nodes[virtual] = {
        ...child,
        props: values,
        version: node.version,
        slots: Object.fromEntries(Object.entries(child.slots).map(([k, v]) => [k, ids(v)])),
      };
      expand(virtual, [...stack, type]);
    }
  }
  for (const id of Object.keys(doc.nodes)) expand(id, []);
  checkTree({ roots: doc.roots, nodes });
  return nodes;
}

function validateNode(doc: DocSnapshot, id: string, node: DocNode, graph: boolean) {
  const { type, props, slots } = node;
  const spec = doc.components[type];
  const table = props.rows || props["bind:status"];
  const data = table ? doc.datasets[table] : undefined;
  if (table && !data) throw new Error(`找不到数据集 ${table}`);
  if (spec?.source) return;
  if (!spec) {
    if (!Object.hasOwn(attrs, type)) throw new Error(`不支持的标签 ${type}`);
    if (Object.keys(slots).some((key) => key !== "default" || !containers.has(type)))
      throw new Error(`${type} 不接受该插槽`);
    if (graph !== (type === "Node" || type === "Edge"))
      throw new Error("FlowGraph 内只接受 Node 和 Edge");
  }
  if ((["Chart", "Table", "Repeat"].includes(type) || spec?.columns.length) && !data)
    throw new Error("需要 rows 数据集");
  if (
    type === "Chart" &&
    (!props.x ||
      !props.y ||
      !["line", "area", "bar", "pie", "donut", "scatter"].includes(props.kind ?? "line"))
  )
    throw new Error("图表需要可识别的 kind 和 x、y 列");
  for (const [key, value] of Object.entries(props)) {
    const dynamic = /^(filter|param|on|set):/.test(key);
    if (
      !spec &&
      !attrs[type]!.includes(key) &&
      !sharedProps.includes(key) &&
      !(
        dynamic &&
        ((key.startsWith("filter:") && data) ||
          (key.startsWith("set:") && type === "Field" && props.type === "button") ||
          (key.startsWith("param:") && ["Action", "Form"].includes(type)))
      )
    )
      throw new Error(`${type} 不接受属性 ${key}`);
    if (key.startsWith("set:") && props["bind:value"] === "view." + key.slice(4))
      throw new Error("按钮不能重复指定同一个视图字段");
    if (dynamic && !keySchema.safeParse(key.split(":")[1]).success)
      throw new Error(`属性 ${key} 无效`);
    if (
      (key.startsWith("on:") || (events.includes(key) && type !== "Value")) &&
      !/^view\.[\p{L}\p{N}_-]+$/u.test(value)
    )
      throw new Error(`${key} 应绑定 view.字段`);
    for (const match of value.matchAll(/\{\{([^{}]+)\}\}/g)) dependencies(doc, match[1]!, true);
    if (key === "visible" || (key === "bind:value" && type === "Value"))
      dependencies(doc, value, true);
  }
  if (data) {
    summaryPlan(type, props, data.columns);
    const columns = [
      ...(spec?.columns ?? []),
      ...Object.keys(props)
        .filter((k) => k.startsWith("filter:"))
        .map((k) => k.slice(7)),
    ];
    if (!spec)
      for (const key of [
        "column",
        "x",
        "y",
        "sort",
        "selectBy",
        "group",
        "field",
        ...(type === "FlowGraph" ? ["start", "end", "label", "status"] : []),
        ...(type === "Repeat" ? ["status", "label"] : []),
        ...(type === "Table" ? ["columns"] : []),
      ])
        if (props[key]) columns.push(...props[key].split(",").map((k) => k.trim()));
    if (type === "Repeat" && props.variant === "checks")
      columns.push(props.status ?? "status", props.label ?? "title");
    for (const key of columns)
      if (key !== "_id" && !data.columns[key]) throw new Error(`${table} 没有列 ${key}`);
  }
  if (type === "Action" || type === "Form") {
    if (!props.request || !doc.actions[props.request])
      throw new Error(`没有动作 ${props.request ?? "request"}`);
    for (const k of Object.keys(props))
      if (k.startsWith("param:") && !doc.actions[props.request]!.inputs[k.slice(6)])
        throw new Error(`未声明的参数 ${k}`);
  }
  if (type === "Chart" && props.variant === "dashboard") {
    if (!["area", "bar", "line"].includes(props.kind ?? "area"))
      throw new Error("指标看板只支持折线、面积或柱形图");
    const series = (props.y ?? "").split(",").map((k) => k.trim());
    if (props.descending === "true" && props.baseline !== undefined)
      throw new Error("计算新增量需要按时间正序排列");
    if (!props.aggregate && series.some((key) => data?.columns[key] !== "number"))
      throw new Error("指标看板需要数值列");
    if (series.some((k) => !k) || series.length > 12 || new Set(series).size !== series.length)
      throw new Error("指标看板需要 1 到 12 个不同的数值列");
    for (const name of ["baseline", "targets", "units"]) {
      const raw = props[name];
      if (raw === undefined) continue;
      const parts = raw.split(",").map((s) => s.trim());
      if (
        parts.length !== series.length ||
        (name !== "units" && parts.some((s) => !s || !Number.isFinite(Number(s))))
      )
        throw new Error(
          `${name} 应按 y 的顺序为每个指标提供一个${name === "units" ? "单位" : "数字"}`,
        );
    }
  }
  if (
    type === "Field" &&
    props.type === "button" &&
    (!props["bind:value"] || props.name || props.default === undefined || !props.label)
  )
    throw new Error("切换视图的按钮需要 label、bind:value 和 default");
  if (type === "Field" && !props.name && !props["bind:value"])
    throw new Error("字段需要 name 或 bind:value");
  if (type === "FlowGraph") {
    const children = slots.default ?? [];
    if (children.length > 500) throw new Error("图形最多 500 个顶点和边");
    const vertices = new Set(children.filter((key) => doc.nodes[key]!.type === "Node"));
    for (const child of children) {
      const edge = doc.nodes[child]!;
      if (data && edge.type === "Node") {
        for (const field of vertexFields(doc, edge.props))
          if (!Object.hasOwn(data.columns, field))
            throw new Error(`顶点 ${child} 引用了 ${table} 不存在的列 ${field}`);
      }
      if (
        edge.type === "Edge" &&
        (!vertices.has(edge.props.from ?? "") || !vertices.has(edge.props.to ?? ""))
      )
        throw new Error(`连线 ${child} 缺少顶点`);
    }
  }
}

/** 只检查结构、引用和类型定义。局部写入时记录内容由数据层分别校验。 */
export function validateStructure(doc: DocSnapshot) {
  if (
    Object.keys(doc.formulas).length > 128 ||
    Object.keys(doc.rules).length > 64 ||
    Object.keys(doc.components).length > 64
  )
    throw new Error("公式、规则或组件过多");
  for (const [name, source] of Object.entries(doc.formulas))
    try {
      dependencies(doc, source, true);
    } catch (e) {
      throw new Error(`公式 ${name} 无效，${(e as Error).message}`, { cause: e });
    }
  for (const action of Object.values(doc.actions)) if (action.when) dependencies(doc, action.when);
  for (const rule of Object.values(doc.rules)) {
    dependencies(doc, rule.when);
    const action = doc.actions[rule.action];
    if (!action || Object.keys(action.inputs).length || action.confirm)
      throw new Error(`规则需要无需输入和确认的动作 ${rule.action}`);
  }
  const nodes = expandTree(doc);
  const expanded = { ...doc, nodes };
  const graphs = new Set(
    Object.values(nodes)
      .filter((n) => n.type === "FlowGraph")
      .flatMap((n) => n.slots.default ?? []),
  );
  for (const [id, node] of Object.entries(nodes)) {
    try {
      validateNode(expanded, id, node, graphs.has(id));
    } catch (error) {
      throw new Error(`节点 ${id}，${(error as Error).message}`, { cause: error });
    }
  }
  commandBindings(expanded);
}

/** 从不受信任的宿主或归档加载快照时调用。未知版本直接拒绝。 */
export function loadSnapshot(input: unknown) {
  const doc = snapshotSchema.parse(input);
  for (const data of Object.values(doc.datasets))
    for (const row of Object.values(data.rows)) checkValues(data.columns, row.values);
  validateStructure(doc);
  return doc;
}

/** 创建时由宿主分配稳定 ID 并解析共享数据源。网络访问不会发生在编译器中。 */
export function compileDoc(
  input: DocInput,
  docId = "local",
  sources: Record<string, Dataset> = {},
): DocSnapshot {
  const { source, datasets: declarations, ...header } = docInputSchema.parse(input);
  const tree = parseSource(source);
  const datasets: Record<string, Dataset> = {};
  for (const [name, data] of Object.entries(declarations)) {
    if (["calc", "row", "view", "props"].includes(name))
      throw new Error(`数据集 ${name} 与保留名称冲突`);
    if (data.source) {
      const shared = sources[data.source];
      if (!shared || data.columns || Object.keys(data.rows).length)
        throw new Error(`共享数据源 ${data.source} 未提供或与本地数据重复`);
      datasets[name] = { ...shared, source: data.source };
    } else datasets[name] = makeDataset(data.rows, data.columns);
  }
  const components = lockComponents({ ...tree, components: header.components });
  const doc: DocSnapshot = {
    ...header,
    ...tree,
    docId: keySchema.parse(docId),
    components,
    formatVersion: 1,
    seq: 1,
    datasets,
  };
  validateStructure(doc);
  return doc;
}

/** 供 Bot 查询基础组件支持的属性，预装组合另见 builtins。 */
export const catalog = Object.fromEntries(
  [...primitives, "Node", "Edge", "Markdown"].map((name) => [
    name,
    [...sharedProps, ...attrs[name]!],
  ]),
);
