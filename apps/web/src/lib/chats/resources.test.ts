import assert from "node:assert/strict";
import { test } from "node:test";
import type { Message } from "@minibot/protocol/api";
import { chatResources, filterResources } from "./resources.ts";

const message: Message = {
  id: "m",
  chatId: "c",
  author: { kind: "member", id: "a" },
  createdAt: 1,
  parts: [
    {
      kind: "text",
      text: "看 [上线手册](https://example.org/A_(B)?v=2)和说明，以及 https://example.org/A_(B)?v=2。",
    },
  ],
  attachments: [{ id: "f", name: "Report.ZIP", size: 8, mime: "application/zip" }],
};

test("同一消息合并重复链接，保留标题、括号和查询串，分别按名称与网址筛选", () => {
  const items = chatResources([message]);
  assert.equal(items.length, 2);
  assert.equal(filterResources(items, "file", " report.zip ")[0]?.name, "Report.ZIP");
  assert.equal(filterResources(items, "link", "EXAMPLE.ORG/A_(B)?v=2")[0]?.name, "上线手册");
  assert.equal(filterResources(items, "all", "手册").length, 1);
  assert.equal(filterResources(items, "file", "example").length, 0);
});
test("不同消息保留各自的来源，新消息在前，不从引用和工具输出收集链接", () => {
  const newer: Message = {
    ...message,
    id: "n",
    createdAt: 2,
    reference: { id: "r", author: message.author, text: "https://ref.org" },
    parts: [
      ...message.parts,
      {
        kind: "tool",
        tool: "bash",
        id: "t",
        target: "ls",
        state: "ok",
        output: "https://tool.org",
      },
    ],
  };
  assert.deepEqual(
    chatResources([message, newer]).map((i) => i.source.id),
    ["n", "n", "m", "m"],
  );
});
test("无资源时为空，已删除的成果保留原消息入口", () => {
  assert.deepEqual(chatResources([]), []);
  const file = message.attachments![0]!;
  const items = chatResources([
    {
      ...message,
      attachments: [],
      parts: [
        { kind: "text", text: "javascript:alert(1) https://" },
        { kind: "deliverable", file, removed: true, deliverableId: "d", toolCallId: "t" },
      ],
    },
  ]);
  assert.equal(items.length, 1);
  assert.ok(items[0]?.kind === "file" && items[0].removed);
});
