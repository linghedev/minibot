/** 工作记录沿用工具的可见性，公开输出只受工具本身的大小约束。 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { toolPolicies } from "#tools/policy.ts";
import { toolVisibility } from "@minibot/protocol";
import { recoverToolEvents, toolEvents } from "./durable-events.ts";

test("公开输出完整保留多字节长文本，私有步骤不求值", () => {
  const events = toolEvents(toolPolicies());
  const output = JSON.stringify({ items: ["甲".repeat(5000), "中间内容", "🌿".repeat(5000)] });
  for (const name of ["mcp__producthunt__get_product_leaderboard", "web_search"]) {
    const recover = recoverToolEvents(toolVisibility);
    const start = events.start("1", name, { limit: 10 });
    assert.deepEqual(recover(start), start);
    const end = events.end("1", name, true, () => output);
    assert.deepEqual(end, { kind: "tool_end", id: "1", ok: true, output });
    assert.deepEqual(recover(end), end);
  }
  assert.deepEqual(
    events.end("2", "browser", true, () => assert.fail("私有内容")),
    { kind: "tool_end", id: "2", ok: true, output: "" },
  );
});
