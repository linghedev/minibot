import assert from "node:assert/strict";
import { test } from "node:test";
import { extractTerms, termTable, readTable } from "./glossary.logic.ts";

const term = {
  name: "北斗",
  category: "产品",
  aliases: ["BD", "发布台"],
  avoided: ["旧版"],
  definition: "构建 | 发布\n<br> &amp; &#124;",
};
test("Markdown 回读保留特殊字符，错误列不会被静默丢弃", () => {
  assert.deepEqual(readTable(termTable([term])), [term]);
  assert.throws(() => readTable(termTable([term]) + "\n| 错列 |"), /第 4 行/);
});
test("从定义句、缩写和引号提取候选，已知说法和重复出现的词只处理一次", () => {
  assert.deepEqual(
    extractTerms("星图是指客户平台。使用「星图」和 SLA，BD 与「旧版」也要看 SLA。", [term]).map(
      (t) => [t.name, t.definition],
    ),
    [
      ["星图", "客户平台"],
      ["SLA", ""],
    ],
  );
});
