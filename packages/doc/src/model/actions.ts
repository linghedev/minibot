/**
 * 宿主和阅读器共用的输入约束。动作参数不能额外携带身份、目标、任意路径或指令。
 */
import type { DocAction, DocSnapshot, Values } from "#schema/index";

/** 无法提交的输入会抛出带字段名的错误，调用者不能只依靠表单控件的限制。 */
export function checkInputs(action: DocAction, values: Values) {
  for (const key of Object.keys(values))
    if (!Object.hasOwn(action.inputs, key)) throw new Error(`当前控件未开放字段 ${key}`);
  for (const [name, field] of Object.entries(action.inputs)) {
    const value = values[name],
      label = field.label ?? name;
    if (value === null || value === undefined || (typeof value === "string" && !value.trim())) {
      if (field.required) throw new Error(`请填写${label}`);
      continue;
    }
    if (
      typeof value !==
      (field.type === "number" ? "number" : field.type === "boolean" ? "boolean" : "string")
    )
      throw new Error(`${label} 的类型不正确`);
    if (field.type === "select" && !field.options?.includes(String(value)))
      throw new Error(`请选择有效的${label}`);
    if (
      field.type === "date" &&
      (!/^\d{4}-\d{2}-\d{2}$/.test(String(value)) ||
        Number.isNaN(Date.parse(String(value))) ||
        new Date(String(value)).toISOString().slice(0, 10) !== value)
    )
      throw new Error(`${label} 日期无效`);
    const measure =
      typeof value === "number" ? value : typeof value === "string" ? value.length : 0;
    if (
      measure < (field.min ?? -Infinity) ||
      measure > (field.max ?? (typeof value === "string" ? 4000 : Infinity))
    )
      throw new Error(`${label} 超出允许范围`);
  }
}

type InputBinding = {
  fields: Set<string>;
  params: Record<string, string>;
  repeat?: string | undefined;
  parents: string[];
};

/** 输入权限属于按钮或表单实例。多个节点即使共用一个动作，也不能提交其他节点开放的字段。 */
export function commandBindings(doc: DocSnapshot) {
  const commands = new Map<string, InputBinding>();
  function visit(id: string, parents: string[], form?: InputBinding, repeat?: string, weight = 1) {
    const node = doc.nodes[id]!,
      p = node.props;
    if (node.type === "Repeat") {
      if (form) throw new Error("重复的表单应放在 Repeat 的每条记录里");
      repeat = p.rows;
      weight *= Math.max(1, Math.min(Number(p.limit) || 50, 50));
      if (weight > 2500) throw new Error("重复组件嵌套过多，请限制每一层的显示条数");
    }
    if (node.type === "Field" && p.name) {
      if (!form || p["bind:value"]) throw new Error(`字段 ${id} 必须属于一个表单`);
      if (form.fields.has(p.name) || Object.hasOwn(form.params, p.name))
        throw new Error(`表单重复绑定 ${p.name}`);
      form.fields.add(p.name);
    }
    if (node.type === "Action" || node.type === "Form") {
      if (form) throw new Error(`表单内不能嵌套操作 ${id}`);
      const params = Object.fromEntries(
        Object.entries(p)
          .filter(([k]) => k.startsWith("param:"))
          .map(([k, value]) => [k.slice(6), value]),
      );
      for (const [key, value] of Object.entries(params)) {
        if (value.includes("{{")) throw new Error("动作参数使用 row.字段、view.字段或固定值");
        if (value.startsWith("row.")) {
          const column = value.slice(4);
          if (!repeat || (column !== "_id" && !doc.datasets[repeat]!.columns[column]))
            throw new Error(`参数 ${key} 没有关联的记录字段`);
        }
      }
      const binding = { fields: new Set<string>(), params, repeat, parents };
      commands.set(id, binding);
      if (node.type === "Form") form = binding;
    }
    for (const child of Object.values(node.slots).flat())
      visit(child, [...parents, id], form, repeat, weight);
  }
  for (const id of doc.roots) visit(id, []);
  for (const [id, binding] of commands) {
    const action = doc.actions[doc.nodes[id]!.props.request!]!;
    for (const name of binding.fields)
      if (!action.inputs[name]) throw new Error(`表单 ${id} 没有声明字段 ${name}`);
    for (const [name, field] of Object.entries(action.inputs)) {
      if (field.required && !binding.fields.has(name) && !Object.hasOwn(binding.params, name))
        throw new Error(`操作 ${id} 未绑定必填字段 ${name}`);
    }
  }
  return commands;
}

/** 只接受对应记录和当前控件可产生的参数。返回绑定信息，供宿主在延迟派发前检查是否已更改。 */
export function checkCommand(doc: DocSnapshot, id: string, inputs: Values, rowId?: string) {
  const binding = commandBindings(doc).get(id);
  const node = doc.nodes[id];
  if (!binding || !node) throw new Error("操作节点不存在");
  const action = doc.actions[node.props.request!]!;
  if (action.disabled) throw new Error("这个操作已停用");
  checkInputs(action, inputs);
  for (const key of Object.keys(inputs))
    if (!binding.fields.has(key) && !Object.hasOwn(binding.params, key))
      throw new Error("当前控件未开放该字段");
  const data = binding.repeat ? doc.datasets[binding.repeat] : undefined;
  const row = rowId ? data?.rows[rowId] : undefined;
  if ((data && !row) || (!data && rowId)) throw new Error("请重新选择有效的记录");
  if (row) {
    const parent = binding.parents.findLast((key) => doc.nodes[key]!.type === "Repeat");
    for (const [key, condition] of Object.entries(doc.nodes[parent!]!.props)) {
      if (
        !key.startsWith("filter:") ||
        !condition ||
        /^(view|row)\./.test(condition) ||
        condition.includes("{{")
      )
        continue;
      const actual = key === "filter:_id" ? rowId : row.values[key.slice(7)];
      if (String(actual) !== condition) throw new Error("请重新选择有效的记录");
    }
  }
  for (const [key, source] of Object.entries(binding.params)) {
    const value = inputs[key] ?? null;
    if (source.startsWith("view.")) continue;
    const expected =
      source === "row._id"
        ? rowId
        : source.startsWith("row.")
          ? (row?.values[source.slice(4)] ?? null)
          : source;
    if (expected !== value) throw new Error("提交值与所选记录或固定参数不一致");
  }
  return {
    repeat: binding.repeat,
    params: binding.params,
    fields: [...binding.fields].toSorted(),
    parents: binding.parents,
  };
}
