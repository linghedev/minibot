/**
 * 公式只允许标量运算和按列汇总。不把字符串交给宿主求值。
 * 先解析依赖再计算，数据量和表达式复杂度各自受限，避免反复扫描同一列。
 */
import type { Dataset, DocSnapshot, Scalar, Values } from "#schema/index";
import { aggregate } from "./query.ts";

type Value = Scalar | Scalar[];
type Expr = { literal: Scalar } | { path: string } | { op: string; args: Expr[] };
const priority: Record<string, number> = {
  "||": 1,
  "&&": 2,
  "==": 3,
  "=": 3,
  "!=": 3,
  ">": 4,
  "<": 4,
  ">=": 4,
  "<=": 4,
  "+": 5,
  "-": 5,
  "*": 6,
  "/": 6,
  "%": 6,
};
const arities: Record<string, [number, number]> = {
  sum: [1, 1],
  avg: [1, 1],
  min: [1, 1],
  max: [1, 1],
  count: [1, 2],
  sumif: [3, 3],
  countif: [2, 2],
  round: [1, 2],
  abs: [1, 1],
  if: [3, 3],
  coalesce: [2, 16],
  lookup: [3, 3],
  last: [1, 1],
};
const pattern =
  /\s*(\d+(?:\.\d+)?|[\p{L}_][\p{L}\p{N}_]*(?:\.[\p{L}\p{N}_-]+)*|"(?:[^"\\]|\\.)*"|>=|<=|==|!=|&&|\|\||[()!,+*/%=<>-])/uy;
const compiled = new Map<string, { expr: Expr; paths: string[] }>();
function parse(source: string) {
  const cached = compiled.get(source);
  if (cached) return cached;
  const text = source.trim().replace(/^=/, "");
  let i = 0,
    position = 0;
  const paths = new Set<string>();
  const tokens: string[] = [];
  while (position < text.length) {
    pattern.lastIndex = position;
    const match = pattern.exec(text);
    if (!match || tokens.length >= 256)
      throw new Error(`公式第 ${position + 1} 字符无法识别或过长`);
    tokens.push(match[1]!);
    position = pattern.lastIndex;
  }
  function expectEnd() {
    if (tokens[i++] !== ")") throw new Error("公式缺少右括号");
  }
  function atom(): Expr {
    const token = tokens[i++];
    if (!token) throw new Error("公式缺少值");
    if (token === "(") {
      const inner = read(1);
      expectEnd();
      return inner;
    }
    if (token === "-" || token === "!") return { op: token === "-" ? "neg" : "!", args: [atom()] };
    if (/^["0-9]/.test(token) || ["true", "false", "null"].includes(token))
      return { literal: JSON.parse(token) as Scalar };
    if (
      !/^[\p{L}_]/u.test(token) ||
      token.split(".").some((k) => k in Object.prototype || k === "prototype")
    )
      throw new Error(`公式中不能使用 ${token}`);
    if (tokens[i] !== "(") {
      paths.add(token);
      return { path: token };
    }
    i++;
    const op = token.toLowerCase();
    const range = arities[op];
    if (!range) throw new Error(`没有公式函数 ${op}`);
    const args = [read(1)];
    while (tokens[i] === ",") {
      i++;
      args.push(read(1));
    }
    expectEnd();
    if (args.length < range[0] || args.length > range[1]) throw new Error(`${op} 的参数个数有误`);
    return { op, args };
  }
  function read(min: number): Expr {
    let expr = atom();
    while (i < tokens.length) {
      const op = tokens[i]!;
      const level = priority[op] ?? 0;
      if (!level || level < min) break;
      i++;
      expr = { op, args: [expr, read(level + 1)] };
    }
    return expr;
  }
  const expr = read(1);
  if (i !== tokens.length) throw new Error(`公式中多余的 ${tokens[i]}`);
  const result = { expr, paths: [...paths] };
  if (compiled.size >= 1000) compiled.clear();
  compiled.set(source, result);
  return result;
}

function scalar(value: Value): Scalar {
  if (Array.isArray(value)) throw new Error("需要先汇总整列数据");
  return value;
}
function column(value: Value) {
  if (!Array.isArray(value)) throw new Error("汇总函数需要一列记录");
  return value;
}
function num(value: Value) {
  const n = Number(scalar(value));
  if (!Number.isFinite(n)) throw new Error("计算需要数字");
  return n;
}
function run(expr: Expr, resolve: (path: string) => Value): Value {
  if ("literal" in expr) return expr.literal;
  if ("path" in expr) return resolve(expr.path);
  const { op, args } = expr;
  const at = (i: number) => run(args[i]!, resolve);
  const a = at(0);
  switch (op) {
    case "if":
      return at(scalar(a) ? 1 : 2);
    case "coalesce":
      for (const arg of args) {
        const v = scalar(run(arg, resolve));
        if (v !== null) return v;
      }
      return null;
    case "&&":
      return Boolean(scalar(a) && scalar(at(1)));
    case "||":
      return Boolean(scalar(a) || scalar(at(1)));
    case "!":
      return !scalar(a);
    case "neg":
      return -num(a);
    case "abs":
      return Math.abs(num(a));
    case "round":
      return Number(
        num(a).toFixed(args.length === 1 ? 0 : Math.trunc(Math.max(0, Math.min(10, num(at(1)))))),
      );
    case "last":
      return column(a).at(-1) ?? null;
    case "sum":
    case "avg":
    case "min":
    case "max":
      return aggregate(op, column(a));
    case "count":
    case "countif": {
      const all = column(a);
      if (args.length === 1) return all.length;
      const value = scalar(at(1));
      return all.filter((v) => v === value).length;
    }
    case "sumif":
    case "lookup": {
      const keys = column(a),
        key = scalar(at(1)),
        values = column(at(2));
      if (keys.length !== values.length) throw new Error("两列的记录数不同");
      if (op === "lookup") return values[keys.indexOf(key)] ?? null;
      return aggregate(
        "sum",
        values.filter((_, i) => keys[i] === key),
      );
    }
  }
  const x = scalar(a),
    y = scalar(at(1));
  switch (op) {
    case "=":
    case "==":
      return x === y;
    case "!=":
      return x !== y;
    case ">":
      return (x ?? 0) > (y ?? 0);
    case "<":
      return (x ?? 0) < (y ?? 0);
    case ">=":
      return (x ?? 0) >= (y ?? 0);
    case "<=":
      return (x ?? 0) <= (y ?? 0);
    case "+":
      return num(x) + num(y);
    case "-":
      return num(x) - num(y);
    case "*":
      return num(x) * num(y);
    case "/":
      return num(y) === 0 ? null : num(x) / num(y);
    case "%":
      return num(y) === 0 ? null : num(x) % num(y);
    default:
      throw new Error("公式操作无效");
  }
}

type Data = Pick<DocSnapshot, "datasets" | "formulas">;

/** 列、视图参数以及嵌套公式的直接和间接依赖。服务端条件不允许读取视图。 */
export function dependencies(doc: Data, source: string, allowView = false) {
  const seen = new Set<string>(),
    stack = new Set<string>();
  function visit(expression: string) {
    for (const path of parse(expression).paths) {
      const [scope, field, extra] = path.split(".");
      if (!scope || !field || extra !== undefined)
        throw new Error(`引用应为 名称.字段，收到 ${path}`);
      if (stack.has(path)) throw new Error(`循环公式 ${[...stack, path].join(" → ")}`);
      if (seen.has(path)) continue;
      seen.add(path);
      if (scope === "calc") {
        const next = doc.formulas[field];
        if (!next || stack.size >= 32) throw new Error(`找不到公式或嵌套过深 ${field}`);
        stack.add(path);
        visit(next);
        stack.delete(path);
      } else if (scope === "view" || scope === "row") {
        if (!allowView) throw new Error(`自动执行条件不能使用 ${scope}`);
      } else if (!doc.datasets[scope] || (field !== "_id" && !doc.datasets[scope]!.columns[field]))
        throw new Error(`找不到列 ${path}`);
    }
  }
  visit(source);
  return [...seen];
}

/** 在一个读取位置共用列和中间结果缓存。返回的函数不对不完整的窗口作汇总。 */
export function calculator(doc: Data, view: Values = {}, row: Values = {}) {
  const cache = new Map<string, Value>(),
    pending = new Set<string>();
  function resolve(path: string): Value {
    if (cache.has(path)) return cache.get(path)!;
    const [scope, field] = path.split(".") as [string, string];
    let result: Value;
    if (scope === "view" || scope === "row")
      result = (scope === "view" ? view : row)[field] ?? null;
    else if (scope === "calc") {
      const source = doc.formulas[field];
      if (!source || pending.has(path) || pending.size >= 32) throw new Error(`无效公式 ${path}`);
      pending.add(path);
      try {
        result = evaluate(source);
      } finally {
        pending.delete(path);
      }
    } else {
      const data: Dataset | undefined = doc.datasets[scope];
      if (!data) throw new Error(`缺少数据集 ${scope}`);
      const keys = Object.keys(data.rows);
      if (data.window !== undefined || (data.total !== undefined && keys.length !== data.total))
        throw new Error("等待完整数据");
      result = field === "_id" ? keys : keys.map((key) => data.rows[key]!.values[field] ?? null);
    }
    cache.set(path, result);
    return result;
  }
  function evaluate(source: string) {
    const result = scalar(run(parse(source).expr, resolve));
    return typeof result === "number" && !Number.isFinite(result) ? null : result;
  }
  return evaluate;
}
