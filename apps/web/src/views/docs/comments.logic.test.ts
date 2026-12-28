import assert from "node:assert/strict";
import { test } from "node:test";
import { quoteOffset, reviewRequest } from "./comments.logic.ts";
const anchor = { seq: 1, nodeId: "intro", quote: "目标", offset: 4 };
test("重复选文按偏移定位，位置变化后不猜测重复项", () => {
  assert.equal(quoteOffset("目标以及目标", anchor), 4);
  assert.equal(quoteOffset("新目标", anchor), 1);
  assert.equal(quoteOffset("目标和目标", anchor), -1);
  assert.equal(quoteOffset("删除", anchor), -1);
});
test("汇总包含节点、引文与回复，排除已解决项", () => {
  const message = { author: "编辑", id: "m", memberId: "a", time: 1, text: "补充日期" };
  const thread = {
    id: "a",
    anchor,
    resolved: false,
    messages: [message, { ...message, text: "本周五" }],
  };
  const text = reviewRequest("doc-id", [
    thread,
    { ...thread, resolved: true, messages: [{ ...message, text: "已撤回" }] },
  ]);
  for (const word of ["doc-id", "intro", "目标", "补充日期", "本周五"])
    assert.ok(text.includes(word));
  assert.ok(!text.includes("已撤回"));
});
