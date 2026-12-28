import assert from "node:assert/strict";
import { test } from "node:test";
import type { PoolRequest } from "@minibot/protocol/api";
import { filterRequests } from "./requests.logic.ts";

const base: PoolRequest = {
  id: "1",
  version: 1,
  title: "导出",
  description: "表格",
  source: "客户访谈",
  proposer: "小林",
  status: "待评估",
  priority: "中",
  followUp: "",
  reason: "",
  origin: null,
};
const items: PoolRequest[] = [
  base,
  { ...base, id: "2", priority: "高", status: "不做", reason: "已有 CSV" },
  { ...base, id: "3", priority: "高", status: "已采纳", followUp: "确认 CSV 格式" },
];

test("优先级相同时保持顺序，不更改缓存", () => {
  assert.deepEqual(
    filterRequests(items, "全部状态", "全部优先级", "").map((r) => r.id),
    ["2", "3", "1"],
  );
  assert.equal(items[0], base);
});
test("状态、优先级和关键词取交集，忽略大小写和两端空白", () => {
  assert.deepEqual(filterRequests(items, "不做", "高", " csv "), [items[1]]);
  assert.deepEqual(filterRequests(items, "已采纳", "中", "csv"), []);
  assert.deepEqual(filterRequests(items, "已采纳", "高", "确认"), [items[2]]);
  for (const key of ["小林", "客户", "表格", "导出"])
    assert.deepEqual(filterRequests(items, "待评估", "中", key), [base]);
});
