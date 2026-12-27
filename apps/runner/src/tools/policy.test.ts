import assert from "node:assert/strict";
import { test } from "node:test";
import { canReplayTool, toolPolicies } from "./policy.ts";
import type { ToolDef } from "./shared.ts";

const tool = (name: string): ToolDef => ({
  name,
  description: name,
  parameters: {},
  execute: async () => "",
});

test("工具默认并行且不重放，只有明确安全的声明允许重放", () => {
  const policies = toolPolicies();
  policies.register(tool("extension"));
  const base = policies.get("extension");
  assert.deepEqual(base, { execution: "parallel", replay: "never", visibility: "public" });
  assert.equal(canReplayTool(base), false);
  assert.equal(canReplayTool({ ...base, replay: "verify" }), false);
  assert.equal(canReplayTool({ ...base, replay: "safe" }), true);
  assert.equal(canReplayTool(undefined), false);
});

test("工具声明不能放宽协议的可见性，后续轮次也不能放宽任务内已生效的可见性", () => {
  const policies = toolPolicies();
  const policy = { execution: "parallel", replay: "safe", visibility: "public" } as const;
  policies.register({ ...tool("office"), policy });
  policies.register({ ...tool("browser"), policy });
  policies.register({ ...tool("computer"), policy });
  policies.register({ ...tool("pi__pi__computer"), policy });
  policies.register({ ...tool("extension"), policy: { ...policy, visibility: "private" } });
  policies.register({ ...tool("extension"), policy });
  assert.equal(policies.get("office").visibility, "summary");
  assert.equal(policies.get("browser").visibility, "private");
  assert.equal(policies.get("pi__browser").visibility, "private");
  assert.deepEqual(policies.get("computer"), {
    execution: "sequential",
    replay: "never",
    visibility: "private",
  });
  assert.equal(policies.get("extension").visibility, "private");
  assert.deepEqual(policies.get("pi__pi__computer"), policies.get("computer"));
});
