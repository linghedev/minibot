/** 验证导出内容、空状态和本地时间边界。 */
import assert from "node:assert/strict";
import test from "node:test";
import type { Message } from "@minibot/protocol/api";
import { chatMarkdown, exportEntries, inRange } from "./chat-export.logic.ts";

const dir = {
  members: new Map([["m", { name: "小林" }]]),
  bots: new Map([["b", { name: "助手" }]]),
};
const file = { id: "f", name: "进度表.csv", size: 25, mime: "text/csv" };
const base: Message = {
  id: "1",
  chatId: "c",
  author: { kind: "member", id: "m" },
  createdAt: new Date(2026, 11, 28, 9, 5, 59, 999).getTime(),
  parts: [{ kind: "text", text: "第一行\n**结论**" }],
  attachments: [file],
};

test("保留换行、发言人和附件，跳过工具输出，不修改消息", () => {
  const messages: Message[] = [
    base,
    {
      id: "2",
      chatId: "c",
      author: { kind: "bot", id: "b" },
      createdAt: base.createdAt + 1,
      parts: [
        { kind: "tool", id: "t", tool: "read", target: "记录", state: "ok", output: "内部记录" },
        { kind: "text", text: "已核对" },
        { kind: "deliverable", deliverableId: "d", toolCallId: "t", file, note: "终稿" },
      ],
    },
  ];
  const original = structuredClone(messages);
  assert.equal(
    chatMarkdown("讨论", exportEntries(messages, dir)),
    "# 讨论\n\n## 小林 · 2026-12-28 09:05:59\n\n第一行\n**结论**\n\n附件：进度表.csv\n\n## 助手 · 2026-12-28 09:06:00\n\n已核对\n\n附件：进度表.csv\n\n终稿\n",
  );
  assert.deepEqual(messages, original);
});
test("时间范围含结束分钟，支持单侧留空", () => {
  const [entry] = exportEntries([base], dir);
  assert.ok(entry);
  assert.ok(inRange(entry, "2026-12-28T09:05", "2026-12-28T09:05"));
  assert.ok(!inRange(entry, "2026-12-28T09:06", ""));
  assert.ok(!inRange(entry, "", "2026-12-28T09:04"));
});
test("仅附件可导出，空消息不生成标题", () => {
  const entries = exportEntries([{ ...base, parts: [] }], dir);
  assert.equal(entries[0]?.body, "附件：进度表.csv");
  assert.equal(
    chatMarkdown("讨论", exportEntries([{ ...base, parts: [], attachments: [] }], dir)),
    "",
  );
});
