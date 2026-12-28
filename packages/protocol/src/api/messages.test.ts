import assert from "node:assert/strict";
import { test } from "node:test";
import type { z } from "zod";
import {
  type Message,
  messageReference,
  messagesQuerySchema,
  retryMessageBodySchema,
  retryMode,
  searchMessagesQuerySchema,
  sendMessageBodySchema,
} from "./messages.ts";

test("重试只接受旧任务编号和临时模型，原文和附件由服务端读取", () => {
  assert.deepEqual(parse(retryMessageBodySchema, { runId: null }), { runId: null });
  const body = { runId: "r", model: "faux/m" };
  assert.deepEqual(parse(retryMessageBodySchema, body), body);
  for (const invalid of [
    {},
    { runId: "" },
    { runId: "r", model: "unknown" },
    { ...body, text: "改写" },
    { ...body, attachments: ["f"] },
  ])
    assert.equal(retryMessageBodySchema.safeParse(invalid).success, false);
});

test("原请求的成员可以重试只读任务，写入、插件、成果和凭证都先核对", () => {
  const request = { id: "q", author: { kind: "member", id: "u" }, text: "问题" } as const;
  const reply: Message = {
    id: "m",
    chatId: "c",
    author: { kind: "bot", id: "b" },
    createdAt: 1,
    parts: [{ kind: "notice", text: "未执行" }],
  };
  assert.equal(retryMode(reply, "u"), undefined);
  reply.reference = request;
  assert.equal(retryMode(reply, "u"), "retry");
  assert.equal(retryMode(reply, "other"), undefined);
  assert.equal(retryMode({ ...reply, fireId: "fire" }, "u"), undefined);
  assert.equal(retryMode({ ...reply, parts: [] }, "u"), undefined);
  for (const status of ["running", "lost", "succeeded"] as const)
    assert.equal(retryMode({ ...reply, run: { id: "r", status, startedAt: 1 } }, "u"), undefined);
  const tool = { kind: "tool", tool: "read", state: "ok", id: "t", target: "a" } as const;
  for (const status of ["failed", "cancelled", "partial"] as const) {
    reply.run = { id: "r", status, startedAt: 1 };
    assert.equal(retryMode({ ...reply, run: { ...reply.run, independent: true } }, "u"), undefined);
    for (const name of [
      "read",
      "source_read",
      "team_brief",
      "tool_search",
      "read_result",
      "memory_search",
      "session_search",
    ] as const)
      assert.equal(retryMode({ ...reply, parts: [{ ...tool, tool: name }] }, "u"), "retry");
    for (const name of [
      "bash",
      "write",
      "edit",
      "deliver",
      "im",
      "message_bot",
      "delegate_task",
      "mcp__a__b",
      "pi__write",
      "routine",
    ] as const)
      assert.equal(
        retryMode({ ...reply, parts: [{ ...tool, state: "error", tool: name }] }, "u"),
        "review",
      );
    assert.equal(
      retryMode(
        {
          ...reply,
          parts: [
            { kind: "secret", connectionId: "c", connection: "a", name: "X", state: "waiting" },
          ],
        },
        "u",
      ),
      "review",
    );
    assert.equal(
      retryMode(
        {
          ...reply,
          parts: [
            {
              kind: "deliverable",
              deliverableId: "d",
              toolCallId: "t",
              file: { id: "f", name: "a", size: 1, mime: "text/plain" },
            },
          ],
        },
        "u",
      ),
      "review",
    );
  }
});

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

test("只接受引用编号，不能伪造引用或用引用代替要发的内容", () => {
  assert.deepEqual(
    parse(sendMessageBodySchema, { text: "回复", replyTo: " m ", reference: { text: "伪造" } }),
    { text: "回复", replyTo: "m" },
  );
  assert.equal(parse(sendMessageBodySchema, { text: "", replyTo: "m" }), "请填写消息");
  assert.equal(sendMessageBodySchema.safeParse({ text: "回复", replyTo: "a\0b" }).success, false);
});

test("引用不嵌套，不收集凭证、工具输出或附件地址，按文件名提示重传", () => {
  const author = { kind: "member", id: "m" } as const;
  const quoted = messageReference({
    id: "a",
    author,
    chatId: "c",
    createdAt: 1,
    reference: { id: "old", author, text: "旧引用" },
    parts: [
      { kind: "text", text: "报告" },
      { kind: "tool", id: "x", target: "命令", tool: "bash", output: "输出", state: "ok" },
      {
        kind: "secret",
        connectionId: "conn",
        connection: "github",
        state: "waiting",
        name: "token",
      },
    ],
    attachments: [{ id: "f", name: "会议.md", mime: "text/markdown", size: 5 }],
  });
  assert.deepEqual(quoted, {
    id: "a",
    author,
    text: "报告\n附件「会议.md」",
    hasAttachments: true,
  });
  const long = messageReference({
    id: "b",
    author,
    chatId: "c",
    createdAt: 2,
    parts: [{ kind: "text", text: "长".repeat(999) + "𠮷野家" }],
  });
  assert.equal(long.text, "长".repeat(999) + "…");
});
