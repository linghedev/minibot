import assert from "node:assert/strict";
import { test } from "node:test";
import type { SharedTable } from "@minibot/protocol/api";
import { visibleGroups, exportCsv, importCsv } from "./tables.logic.ts";
const members = [{ id: "u", name: "小林", email: "lin@example.test" }];
const table: SharedTable = {
  name: "客户",
  columns: [
    { name: "备注", type: "text", options: [] },
    { name: "数量", type: "number", options: [] },
    { name: "负责人", type: "member", options: [] },
  ],
  rows: ["12", "3", "8"].map((数量, id) => ({
    id,
    cells: { 数量, 备注: '文本,"引号"\n下一行', 负责人: id === 2 ? "" : "u" },
    updatedAt: 1,
    updatedBy: "小林",
  })),
};
test("按成员筛选，数字排序后分组，导出的 CSV 可按原顺序导入", () => {
  const groups = visibleGroups(table, members, {
    query: "小林",
    filter: "负责人",
    sort: "数量",
    desc: false,
    group: "负责人",
  });
  assert.deepEqual(
    groups.map((g) => g.label),
    ["小林"],
  );
  const csv = exportCsv(table, groups[0]!.items, members);
  assert.deepEqual(
    importCsv(csv, table),
    ["3", "12"].map((数量) => ({ 数量, 备注: '文本,"引号"\n下一行', 负责人: "lin@example.test" })),
  );
});
test("拒绝不完整的 CSV、重名列和未知列", () => {
  for (const text of ['备注\n"内容', "备注,数量\n一", "备注,备注\n一,二", "未知\n一"])
    assert.throws(() => importCsv(text, table));
});
