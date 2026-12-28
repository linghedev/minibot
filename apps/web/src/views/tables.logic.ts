/** 表格视图的纯函数。筛选、排序、分组和导出共用同一份可见行。 */
import type { SharedTable, Member, TableRecord } from "@minibot/protocol/api";

/** 成员列显示姓名，CSV 用可区分同名成员的邮箱。 */
export function displayCell(
  row: TableRecord,
  key: string,
  table: SharedTable,
  members: Member[],
  csv = false,
) {
  const v = row.cells[key] ?? "";
  if (!v || table.columns.find((c) => c.name === key)?.type !== "member") return v;
  const member = members.find((m) => m.id === v);
  return member ? (csv ? member.email : member.name) : v;
}
/** 空分组键表示平铺，数字列按数值比较。 */
export function visibleGroups(
  table: SharedTable,
  members: Member[],
  view: { filter: string; query: string; sort: string; desc: boolean; group: string },
) {
  const { filter, query, sort, desc, group } = view;
  const rows = table.rows.filter((r) =>
    table.columns.some(
      (c) =>
        (!filter || filter === c.name) &&
        displayCell(r, c.name, table, members).toLowerCase().includes(query.trim().toLowerCase()),
    ),
  );
  const numeric = table.columns.find((c) => c.name === sort)?.type === "number";
  if (sort)
    rows.sort((a, b) => {
      const x = displayCell(a, sort, table, members),
        y = displayCell(b, sort, table, members);
      if (!x || !y) return Number(!x) - Number(!y);
      return (desc ? -1 : 1) * (numeric ? Number(x) - Number(y) : x.localeCompare(y, "zh-CN"));
    });
  const groups = new Map<string, TableRecord[]>();
  for (const row of rows) {
    const key = group ? (row.cells[group] ?? "") : "";
    const list = groups.get(key) ?? [];
    list.push(row);
    groups.set(key, list);
  }
  return [...groups].map(([key, items]) => ({
    key,
    label: group ? displayCell(items[0]!, group, table, members) || "未填写" : "",
    items,
  }));
}
/** 导出原表的用户列，不把历史修改人当成导入者。 */
export function exportCsv(table: SharedTable, rows: TableRecord[], members: Member[]) {
  const keys = table.columns.map((c) => c.name);
  return (
    "\ufeff" +
    [keys, ...rows.map((r) => keys.map((k) => displayCell(r, k, table, members, true)))]
      .map((row) => row.map((v) => '"' + v.replaceAll('"', '""') + '"').join(","))
      .join("\r\n")
  );
}
/** 第一行是列名，允许部分列和换序。引号内的换行保留，整份文件解析通过后才交给服务端。 */
export function importCsv(text: string, table: SharedTable) {
  const data: string[][] = [];
  let row: string[] = [],
    field = "",
    quoted = false,
    closed = false;
  const source = text.replace(/^\ufeff/, "");
  for (let i = 0; i <= source.length; i++) {
    const ch = source[i];
    if (quoted) {
      if (ch === undefined) throw new Error("CSV 引号未闭合");
      if (ch !== '"') field += ch;
      else if (source[i + 1] === '"') {
        field += '"';
        i++;
      } else {
        quoted = false;
        closed = true;
      }
    } else if (ch === "," || ch === "\r" || ch === "\n" || ch === undefined) {
      row.push(field);
      field = "";
      closed = false;
      if (ch !== ",") {
        if (row.some((v) => v !== "")) data.push(row);
        row = [];
        if (ch === "\r" && source[i + 1] === "\n") i++;
      }
    } else if (ch === '"' && !field && !closed) quoted = true;
    else if (closed || ch === '"') throw new Error("CSV 引号位置不正确");
    else field += ch;
  }
  const keys = data.shift()?.map((k) => k.trim());
  if (!keys || !data.length) throw new Error("请提供表头和至少一行记录");
  if (
    new Set(keys).size !== keys.length ||
    keys.some((k) => !table.columns.some((c) => c.name === k))
  )
    throw new Error("首行请使用当前表的列名，列名不能重复");
  return data.map((values, i) => {
    if (values.length !== keys.length) throw new Error(`第 ${i + 1} 条记录与表头列数不一致`);
    return Object.fromEntries(keys.map((key, j) => [key, values[j]!]));
  });
}
