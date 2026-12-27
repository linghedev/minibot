/** 回读结果中间的字段和页尾，分页不丢失代理对。 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { resultPreview, readResultPage, readResultSchema } from "./results.ts";

test("榜单的结构、上游游标、关键词和记录分页都可用", () => {
  const id = "mcp_case";
  const products = Array.from({ length: 80 }, (_, i) => ({
    rank: i + 1,
    name: i === 40 ? "中间标记" : "测试",
    meta: { amount: "x".repeat(1000) },
  }));
  const text = JSON.stringify({
    text: "前言",
    tags: ["榜单"],
    structuredContent: {
      data: {
        products,
        pageInfo: { hasNextPage: true, endCursor: "end-page" },
        has_more: true,
        next_cursor: "end-123",
      },
    },
  });
  const preview = JSON.parse(resultPreview(id, text, 800));
  assert.equal(preview.records, 80);
  assert.equal(preview.pagination.endCursor, "end-page");
  assert.equal(preview.pagination.hasNextPage, true);
  assert.equal(preview.pagination.next_cursor, "end-123");
  assert.equal(preview.nextOffset, 800);
  assert.ok(!preview.excerpt.includes("中间标记"));
  const matched = JSON.parse(readResultPage(text, { id, query: "中间标记", limit: 100 }));
  assert.equal(matched.matchOffset, text.indexOf("中间标记"));
  assert.match(matched.text, /中间标记/);
  const page = JSON.parse(readResultPage(text, { id, unit: "record", offset: 40, limit: 2 }));
  assert.deepEqual(page.records, products.slice(40, 42));
  assert.equal(page.nextOffset, 42);
  assert.equal(
    JSON.parse(readResultPage(text, { id, unit: "record", offset: 79 })).nextOffset,
    null,
  );
  assert.throws(() => readResultPage(text, { id, offset: text.length + 1 }), /超出范围/);
});

test("编号不接受路径，字符模式在代理对之间切分时可以无损续读", () => {
  assert.ok(!readResultSchema.safeParse({ id: "../sessions/log" }).success);
  assert.ok(!readResultSchema.safeParse({ id: "foo", query: "x", unit: "record" }).success);
  const text = "abc😀def";
  const one = JSON.parse(readResultPage(text, { id: "abc", limit: 4 }));
  const two = JSON.parse(readResultPage(text, { id: "abc", offset: one.nextOffset }));
  assert.equal(one.text + two.text, text);
});
