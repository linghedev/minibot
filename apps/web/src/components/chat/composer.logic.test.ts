import assert from "node:assert/strict";
import { test } from "node:test";
import { activeMention, applyMention } from "./composer.logic.ts";

test("@ 在开头或空白之后才算", () => {
  assert.deepEqual(activeMention("@db", 3), { start: 0, query: "db" });
  assert.deepEqual(activeMention("看看 @", 4), { start: 3, query: "" });
  assert.equal(activeMention("ops@ex", 6), undefined);
});

test("@ 后面已经有空白就不算正在输入", () => {
  assert.equal(activeMention("@db-01 看看", 9), undefined);
});

test("只看光标前面的部分", () => {
  assert.deepEqual(activeMention("@db 看看", 3), { start: 0, query: "db" });
});

test("替换正在输入的提及并补空格，光标移到空格后", () => {
  const value = "请 @d 看看";
  const result = applyMention(value, 4, { start: 2, query: "d" }, "db-01");
  assert.deepEqual(result, { value: "请 @db-01  看看", caret: 9 });
});
