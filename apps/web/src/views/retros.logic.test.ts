import assert from "node:assert/strict";
import { test } from "node:test";
import { retroMarkdown } from "./retros.logic.ts";
test("导出保留匿名、合并数量和行动进展，正文不产生额外标题", () => {
  const md = retroMarkdown({
    id: "internal",
    version: 2,
    hostName: "小白",
    hostId: "hidden",
    start: "2026-12-01",
    end: "2026-12-10",
    title: "第一轮",
    published: true,
    entries: [
      {
        kind: "action",
        text: "说明\n# 示例",
        author: null,
        id: "private",
        owner: { id: "private", name: "小林" },
        status: "doing",
        count: 2,
      },
    ],
  });
  assert.ok(md.includes("匿名 · 合并 2 条 · 负责人 小林 · 进行中"));
  assert.doesNotMatch(md, /private|hidden|internal|^# 示例/m);
  assert.match(md, /## 做得好的[\s\S]*## 要改进的[\s\S]*## 行动项/);
});
