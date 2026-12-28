// 快捷指令只展开明确的名称。参数可以跨行，群聊的点名和技能语法要原样保留。
import assert from "node:assert/strict";
import { test } from "node:test";
import { expandShortcut, readShortcuts, shortcutProblem, shortcuts } from "./shortcuts.logic.ts";

const custom = { name: "周报", prompt: "按项目整理", hint: "填写本周进展" };
const items = shortcuts([custom]);
function expand(text: string) {
  return expandShortcut(text, [{ name: "开发 Bot" }, { name: "小李" }], items);
}
test("待办和搜索要求参数，总结和纪要可直接发", () => {
  for (const name of ["待办", "搜索"]) {
    assert.equal(expand("/" + name + "  ")?.missing, true);
    assert.equal(expand("/" + name + " 计划")?.missing, false);
  }
  for (const name of ["总结", "纪要"]) assert.equal(expand("/" + name)?.missing, false);
});
test("多位群聊成员和多行参数保留，提示文字不发送", () => {
  assert.equal(expand("/周报")?.missing, true);
  assert.equal(
    expand("@开发 Bot @小李 /周报  进展一\n进展二")?.text,
    "@开发 Bot @小李 按项目整理\n进展一\n进展二",
  );
});
test("技能、路径和正文里的斜杠照常发送", () => {
  for (const text of [
    "/skill:周报",
    "/总结/草稿",
    "/纪要.md",
    "看 /搜索",
    "/待办事项",
    "/grill-me",
  ])
    assert.equal(expand(text), undefined);
});
test("个人指令读取时跳过损坏的记录和内置名称", () => {
  assert.deepEqual(readShortcuts("["), []);
  assert.deepEqual(readShortcuts(JSON.stringify([null, {}, custom, { ...custom, name: "搜索" }])), [
    custom,
  ]);
  assert.ok(shortcutProblem({ ...custom, name: "两个 词" }));
  assert.ok(shortcutProblem({ ...custom, prompt: " " }));
});
