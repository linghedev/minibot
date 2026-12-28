/** 导出必须排除原文和待审核项。 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { minutes } from "./meetings.logic.ts";
test("Markdown 只包含确认项及待办状态", () => {
  const task = {
    kind: "task" as const,
    owner: "阿明",
    due: "周五",
    id: "a",
    confirmed: true,
    done: true,
    text: "发布",
  };
  const md = minutes({
    title: "周会",
    source: "私下讨论",
    id: "1",
    revision: 1,
    createdAt: 0,
    items: [task, { ...task, id: "b", confirmed: false, text: "未确认提议" }],
  });
  assert.match(md, /\[x\] 发布（负责人：阿明，截止：周五）/);
  assert.doesNotMatch(md, /私下讨论|未确认提议/);
});
