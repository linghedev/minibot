import assert from "node:assert/strict";
import { test } from "node:test";
import { extractChatTaskTodos } from "./extract.ts";

test("按发言日跨年推算，区分点名、自领和未分配", () => {
  const drafts = extractChatTaskTodos(
    {
      id: "m",
      chatId: "g",
      author: { kind: "member", id: "a" },
      createdAt: new Date(2026, 11, 31, 21).getTime(),
      parts: [
        { kind: "text", text: "1. @小吴 明天 前发版；我来下周一写文档\n修复登录 2027-01-10" },
      ],
    },
    [{ name: "小吴", id: "b", email: "b@example.com" }],
  );
  assert.deepEqual(
    drafts.map((t) => [t.title, t.ownerId, t.due]),
    [
      ["发版", "b", "2027-01-01"],
      ["写文档", "a", "2027-01-04"],
      ["修复登录", null, "2027-01-10"],
    ],
  );
});
