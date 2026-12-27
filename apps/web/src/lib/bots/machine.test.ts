import assert from "node:assert/strict";
import { test } from "node:test";
import { botLook } from "./machine.ts";

test("侧栏无需主机列表即可识别工作环境，只有就绪的 Bot 显示执行状态", () => {
  for (const status of ["pending", "confirm", "unavailable", "offline"] as const) {
    const look = botLook({ workspace: { id: "w", status }, running: true });
    assert.equal(look.mood, "offline");
    assert.equal(look.presence, status === "offline" ? "offline" : undefined);
    assert.match(look.status, /^工作环境/);
  }
  assert.equal(botLook({ running: false }).status, "工作环境暂不可用");
  const workspace = { id: "w", status: "ready" as const };
  assert.deepEqual(botLook({ workspace, running: true }), {
    mood: "working",
    presence: "online",
    status: "正在处理",
  });
  assert.deepEqual(botLook({ workspace, running: false }), {
    mood: "idle",
    presence: "online",
    status: "",
  });
});
