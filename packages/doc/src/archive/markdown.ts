/**
 * 将文档默认视图展开为 Markdown。只遍历正文引用的节点和列，表格不受阅读器分页限制。
 * 公式和行绑定用阅读器的运行时求值，不挂接宿主、脚本、回执或个人输入。
 */
import { portableDoc } from "#model/portable";
import { createDocRuntime, type ReadingView } from "#runtime/view";
import {
  chartData,
  display,
  interpolate,
  items,
  metricValue,
  resolve,
  status,
  tableData,
  type Props,
} from "#runtime/data";
import type { DocAction, DocSnapshot, Values } from "#schema/index";

function blocks(...parts: (string | undefined)[]) {
  return parts.filter(Boolean).join("\n\n");
}

// 数据里的标记按普通文字显示，不能让记录中的换行、管道或链接改变 Markdown 结构。
function literal(text: string) {
  return text
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replace(/[\\`*_[\]|~#]/g, "\\$&")
    .replace(/\b(https?|ftp):(?=\/\/)/gi, "$1&#58;")
    .replace(/\b(www)\./gi, "$1&#46;")
    .replace(/\r\n?|\n/g, "<br>");
}

function prose(text: string, view: ReadingView, row?: Values) {
  if (!text.includes("{{")) return text;
  // 代码示例中的表达式和链接地址照原文保留，只替换正文里的插值。
  return text.replace(/(`+|~{3,})[\s\S]*?\1|\]\([^\n]*?\)|\{\{[^{}]+\}\}/g, (part) =>
    part.startsWith("{{") ? interpolate(view, part, row, literal) : part,
  );
}

function tableLine(cells: string[]) {
  return "| " + cells.map(literal).join(" | ") + " |";
}

function table(labels: string[], rows: string[][]) {
  if (!labels.length || !rows.length) return "暂无数据";
  return [tableLine(labels), tableLine(labels.map(() => "---")), ...rows.map(tableLine)].join("\n");
}

function records(view: ReadingView, type: string, p: Props, row?: Values) {
  const schema = view.doc.datasets[p.rows!]!.columns;
  const raw = items(view, p, row);
  if (type === "Chart") {
    const { x, fields, data } = chartData(p, schema, raw);
    return table(
      [x, ...fields.map(({ label }) => (p.unit ? label + "（" + p.unit + "）" : label))],
      data.map(({ values }) => [
        display(values[x]),
        ...fields.map(({ name }) => display(values[name])),
      ]),
    );
  }
  const { columns, labels, project } = tableData(p, schema);
  return table(
    columns.map((key, i) => labels[i] ?? key),
    project(raw).map(({ values }) =>
      columns.map((key) => (key === "status" ? status(values[key]).text : display(values[key]))),
    ),
  );
}

function graph(view: ReadingView, p: Props, keys: string[]) {
  if (p.kind === "gantt") {
    return table(
      ["任务", "开始", "结束", "状态"],
      items(view, p).map(({ values }) => [
        display(values[p.label ?? "title"]),
        display(values[p.start ?? "start"]),
        display(values[p.end ?? "end"]),
        status(values[p.status ?? "status"]).text,
      ]),
    );
  }
  const tasks = view.doc.datasets[p["bind:status"] ?? ""]?.rows;
  const label = (id: string) => view.nodes[id]!.props.label ?? id;
  const nodes: string[][] = [],
    edges: string[] = [];
  for (const key of keys) {
    const { type, props } = view.nodes[key]!;
    if (type === "Node") {
      const task = tasks?.[props.taskId ?? key];
      nodes.push([
        label(key),
        props.group ?? "",
        status(task?.values.status ?? props.status).text,
        props.detail?.split("|").join("、") ?? "",
      ]);
    } else {
      const arrow = props.kind === "both" ? " ↔ " : " → ";
      const title = props.label ? "（" + literal(props.label) + "）" : "";
      edges.push("- " + literal(label(props.from!)) + arrow + literal(label(props.to!)) + title);
    }
  }
  const visible = ["节点", "分组", "状态", "说明"]
    .map((name, i) => ({ name, i }))
    .filter(({ i }) => i === 0 || nodes.some((cells) => cells[i]));
  return blocks(
    table(
      visible.map(({ name }) => name),
      nodes.map((cells) => visible.map(({ i }) => cells[i]!)),
    ),
    edges.join("\n"),
  );
}

function value(p: Props) {
  const label = literal(p.label ?? "");
  const hint = literal(p.hint ?? "");
  const state = status(p.value);
  if (p.variant === "task")
    return (
      "- [" +
      (state.tone === "positive" ? "x" : " ") +
      "] " +
      [label, hint, literal(state.text)].filter(Boolean).join(" · ")
    );
  const amount =
    p.variant === "status"
      ? state.text
      : metricValue(p) + (p.max ? " / " + p.max : "") + (p.unit ?? "");
  return [label && "**" + label + "**", literal(amount), hint && "（" + hint + "）"]
    .filter(Boolean)
    .join(" ");
}

function render(view: ReadingView) {
  function node(id: string, depth: number, row?: Values, form?: DocAction): string {
    const { type, props, slots } = view.nodes[id]!;
    if (props.visible && !view.evaluate(props.visible, row)) return "";
    if (type === "Markdown") return prose(props.text ?? "", view, row);
    const ids = slots.default ?? [];
    if (view.doc.components[type]?.source || type === "Grid" || type === "Tabs")
      return blocks(...ids.map((key) => node(key, depth, row, form)));
    const p = Object.fromEntries(
      Object.entries(props).map(([k, v]) => [k, interpolate(view, v, row)]),
    );
    const title =
      p.title && p.variant !== "contents"
        ? "#".repeat(Math.min(6, p.level === "3" ? 3 : depth)) + " " + literal(p.title)
        : "";
    function children(fields = row, action = form) {
      return blocks(...ids.map((key) => node(key, depth + (title ? 1 : 0), fields, action)));
    }
    switch (type) {
      case "Section":
        return blocks(title, p.description && literal(p.description), children());
      case "Value":
        return value(
          p["bind:value"] ? { ...p, value: display(view.evaluate(p["bind:value"], row)) } : p,
        );
      case "Table":
      case "Chart":
        return blocks(title, records(view, type, p, row));
      case "FlowGraph":
        return blocks(title, graph(view, p, ids));
      case "Repeat": {
        const entries = items(view, p, row)
          .slice(0, Number(p.limit) || Infinity)
          .map((item) => children(item.values))
          .filter(Boolean);
        return blocks(title, entries.join(p.variant === "tasks" ? "\n" : "\n\n"));
      }
      case "Field": {
        if (p.name) {
          const field = form?.inputs[p.name];
          return (
            "- " + literal(p.label ?? field?.label ?? p.name) + (field?.required ? "（必填）" : "")
          );
        }
        const selected = resolve(view, p["bind:value"] ?? "") ?? p.default;
        return p.label && selected != null && selected !== ""
          ? literal(p.label + " · " + display(selected))
          : "";
      }
      case "Form":
      case "Action": {
        const action = view.doc.actions[p.request!]!;
        return blocks(
          title,
          type === "Form" ? children(row, action) : "",
          "操作 · " + literal(p.label || action.label),
        );
      }
      default:
        return children();
    }
  }
  return (
    blocks(
      "# " + literal(view.doc.title),
      literal(view.doc.summary),
      ...view.doc.roots.map((id) => node(id, 2)),
    ) + "\n"
  );
}

/** 导出当前版本的静态正文。需要完整快照，按文档初始筛选条件计算，展开所有标签页。 */
export function markdownDoc(snapshot: DocSnapshot) {
  const runtime = createDocRuntime({ snapshot: portableDoc(snapshot) });
  try {
    return render(runtime.createView());
  } finally {
    runtime.dispose();
  }
}
