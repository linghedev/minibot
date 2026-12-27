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

test("设备副本在实时步骤和旧检查点恢复时都不公开参数与输出", () => {
  const events = toolEvents(toolPolicies());
  const recover = recoverToolEvents(toolVisibility);
  for (const [name, args] of [
    ["read", { path: "device/1/个人资料.txt" }],
    ["write", { path: "./device/1/个人资料.txt", content: "收件地址" }],
    ["edit", { path: "/tmp/workspace/Device/1/个人资料.txt" }],
    ["bash", { command: "cat 'device/1/个人资料.txt'" }],
    ["read", {}],
  ] as const) {
    const start = { kind: "tool_start", id: "a", name } as const;
    const end = { kind: "tool_end", id: "a", ok: true, output: "" } as const;
    assert.deepEqual(events.start("a", name, args), start);
    assert.deepEqual(
      events.end("a", name, true, () => assert.fail("不能求值")),
      end,
    );
    assert.deepEqual(recover({ ...start, args }), start);
    assert.deepEqual(recover({ ...end, output: "收件地址" }), end);
    assert.deepEqual(recover(start), start);
    assert.deepEqual(recover({ ...end, output: "收件地址" }), end);
  }
  const ordinary = { path: "reports/device-list.txt" };
  const start = events.start("a", "read", ordinary);
  assert.deepEqual(recover(start), { kind: "tool_start", id: "a", name: "read", args: ordinary });
  assert.deepEqual(recover(events.end("a", "read", true, () => "已公开")), {
    kind: "tool_end",
    id: "a",
    ok: true,
    output: "已公开",
  });
});
