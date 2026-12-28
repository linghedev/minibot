/** 提及位置基于去掉首尾空白的 UTF-16 正文；草稿里持续保存选中的编号。 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { memberMentionText, type GroupMention } from "@minibot/protocol/api";
import { draftMentions, editMentions } from "./mentions.ts";

const bots = [{ id: "b", name: "编辑" }];
const editor = { id: "u", name: "编辑" };
const li = { id: "abcd-1", name: "小李" };
const other = { id: "abcd-2", name: "小李" };
const chosen: GroupMention = { kind: "member", id: li.id, start: 0, end: 3 };

test("发送结果未确认时，新建的同名 Bot 不能在原文重试时收到请求", () => {
  assert.equal(draftMentions("@编辑", [], bots, [], true).stale, true);
  assert.equal(draftMentions("@编辑", [], bots, []).stale, false);
});

test("名字相同的人和 Bot 使用不同称呼，表情与首尾空白不影响编号和区间", () => {
  const people = [editor, li, other];
  const names = [editor, other].map((person) => memberMentionText(person, bots, people));
  const value = `  🪴 @编辑 ${names.join(" ")}   `;
  const { mentions, stale } = draftMentions(value, [], bots, people);
  assert.equal(stale, false);
  assert.deepEqual(
    mentions.map((m) => m.id),
    ["b", "u", other.id],
  );
  assert.deepEqual(
    mentions.map((m) => value.trim().slice(m.start, m.end)),
    ["@编辑", ...names],
  );
  assert.equal(mentions[0]!.start, 3);
});

test("草稿改动保留没碰到的选择，改了名字后旧编号失效", () => {
  const shifted = editMentions("@小李", "你好 @小李", [chosen], 3);
  assert.deepEqual(shifted, [{ ...chosen, start: 3, end: 6 }]);
  assert.deepEqual(editMentions("你好 @小李", "你好 @小李，看看", shifted, 9), shifted);
  assert.deepEqual(editMentions("你好 @小李", "你好 @小赵", shifted, 6), []);
  assert.equal(draftMentions("@小李", [chosen], [], [li, other]).stale, false);
  assert.equal(draftMentions("@小李", [chosen], [], [other]).stale, true);
  assert.equal(draftMentions("@小李", [chosen], [other], [li]).stale, true);
});

test("从两个同名人中删去任一人或原地重选时，按光标和选择更新编号", () => {
  const next = { ...chosen, id: other.id };
  const both = [chosen, { ...next, start: 4, end: 7 }];
  assert.deepEqual(editMentions("@小李 @小李", "@小李", both, 0), [next]);
  assert.deepEqual(editMentions("@小李 @小李", "@小李", both, 3), [chosen]);
  assert.deepEqual(editMentions("@小李", "@小李", [chosen], 3, [next]), [next]);
});
