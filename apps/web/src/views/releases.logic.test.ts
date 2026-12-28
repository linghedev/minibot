/** 版本对照和导出只使用选中版本的内容。 */
import assert from "node:assert/strict";
import { test } from "node:test";
import type { Release } from "@minibot/protocol/api";
import { paths } from "#lib/paths.ts";
import { changes, markdown } from "./releases.logic.ts";
test("改写保留原文，删除和补充单列，导出带绝对链接", () => {
  const item = {
    id: "a",
    section: "新增" as const,
    text: "导出",
    source: { kind: "对话" as const, id: "c", messageId: "m", label: "群聊" },
  };
  const first: Release = {
    id: "r",
    version: 1,
    title: "周报",
    author: "成员",
    createdAt: 0,
    items: [item, { ...item, id: "b", text: "旧条目" }],
  };
  const next = {
    ...first,
    version: 2,
    items: [
      { ...item, text: "导出文件" },
      { ...item, id: "c", text: "分享" },
    ],
  };
  assert.deepEqual(
    changes(first, next).map((r) => [r.old, r.next]),
    [
      ["新增 · 导出", "新增 · 导出文件"],
      ["", "新增 · 分享"],
      ["新增 · 旧条目", ""],
    ],
  );
  const md = markdown(next, paths(""), "https://example.org");
  assert.ok(md.includes("[群聊](https://example.org/chats/c?message=m)"));
  assert.ok(!md.includes("旧条目"));
  assert.equal(md.match(/^## /gm)?.length, 4);
});
