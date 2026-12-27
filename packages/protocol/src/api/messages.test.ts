import assert from "node:assert/strict";
import { test } from "node:test";
import type { z } from "zod";
import {
  messagesQuerySchema,
  searchMessagesQuerySchema,
  sendMessageBodySchema,
} from "./messages.ts";

// 解析出的值，或者第一条原因（server 只报第一条）。
function parse(schema: z.ZodType, body: unknown): unknown {
  const result = schema.safeParse(body);
  return result.success ? result.data : result.error.issues[0]?.message;
}

test("发消息：文字去掉首尾空白，没列出的字段去掉；带附件时文字可以为空", () => {
  assert.deepEqual(parse(sendMessageBodySchema, { text: " 在吗 ", extra: 1 }), { text: "在吗" });
  assert.deepEqual(parse(sendMessageBodySchema, { text: " ", attachments: ["f1", "f2"] }), {
    text: "",
    attachments: ["f1", "f2"],
  });
});

test("发消息：每种不合格的写法报原来的那句话，附件先于文字", () => {
  const cases: [unknown, string][] = [
    [{}, "请填写消息"],
    [{ text: 42 }, "请填写消息"],
    [{ text: "  \n " }, "请填写消息"],
    [{ text: "", attachments: [] }, "请填写消息"],
    [{ text: "长".repeat(20_001) }, "消息不能超过 20000 个字符"],
    [{ text: "hi", attachments: "x" }, "附件要是文件 id 的列表"],
    [{ text: "hi", attachments: null }, "附件要是文件 id 的列表"],
    [{ text: "hi", attachments: [1] }, "附件要是文件 id 的列表"],
    [{ text: "hi", attachments: ["x".repeat(101)] }, "附件要是文件 id 的列表"],
    [{ text: "hi", attachments: ["a", "a"] }, "附件里有重复的文件"],
    [
      { text: "", attachments: Array.from({ length: 11 }, (_, i) => `f${i}`) },
      "一条消息最多带 10 个附件",
    ],
    // 个数和重复都不对时报个数；附件和文字都不对时报附件。
    [
      { text: "hi", attachments: Array.from({ length: 11 }, () => "f") },
      "一条消息最多带 10 个附件",
    ],
    [{ attachments: "x" }, "附件要是文件 id 的列表"],
    [{ text: "长".repeat(20_001), attachments: ["a", "a"] }, "附件里有重复的文件"],
  ];
  for (const [body, error] of cases)
    assert.equal(parse(sendMessageBodySchema, body), error, JSON.stringify(body).slice(0, 80));
});

test("取消息的查询参数：limit 是 1 到 200 的整数，解析成数字；before 原样", () => {
  assert.deepEqual(parse(messagesQuerySchema, {}), {});
  assert.deepEqual(parse(messagesQuerySchema, { limit: "200", before: "" }), {
    limit: 200,
    before: "",
  });
  for (const limit of ["0", "201", "abc", "1.5", "", "1000", "-1"])
    assert.equal(parse(messagesQuerySchema, { limit }), "limit 要是 1 到 200 之间的整数", limit);
});

test("搜索正文时去掉前后空格，关键词最多 100 个字符", () => {
  assert.equal(searchMessagesQuerySchema.safeParse({ q: "a".repeat(101) }).success, false);
  assert.deepEqual(parse(searchMessagesQuerySchema, { q: "  80%_  " }), { q: "80%_" });
});
