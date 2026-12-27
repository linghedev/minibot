import assert from "node:assert/strict";
import { test } from "node:test";
import type { Bot, Machine } from "@minibot/protocol/api";
import {
  botMentionCandidate,
  canMoveWorkspace,
  workspaceMood,
  workspaceOptions,
  workspaceProblem,
  workspaceStatus,
} from "./workspace.ts";

function machine(id: string, values: Partial<Machine> = {}): Machine {
  return {
    id,
    name: id,
    isHost: false,
    online: true,
    os: "linux",
    arch: "x64",
    runnerVersion: "1",
    lastSeenAt: 100,
    running: 0,
    ...values,
  };
}

const bot: Bot = {
  id: "helper",
  name: "团队助手",
  machineId: "host",
  workspace: { id: "workspace-helper", status: "ready" },
  running: false,
  chatId: "chat",
  prompt: "",
  memory: "",
  thinking: "high",
};

test("只有 Server 标记的工作环境进入高级选项，同名设备和旧 Runner 均不进入", () => {
  const host = machine("host", { isHost: true, workspace: true });
  const ready = machine("backup", { workspace: true });
  const offline = machine("away", { workspace: true, online: false });
  const personal = machine("personal", { name: ready.name, workspace: false });
  const legacy = machine("legacy", { isHost: true });
  assert.deepEqual(workspaceOptions([personal, ready, legacy, offline, host]), [
    host,
    offline,
    ready,
  ]);
  assert.equal(canMoveWorkspace(bot, ready), true);
  for (const target of [undefined, host, personal, offline, legacy])
    assert.equal(canMoveWorkspace(bot, target), false);
  assert.equal(canMoveWorkspace({ ...bot, running: true }, ready), false);
});

test("待启用和待确认可以显式选择已登记环境，状态不按同名 Runner 推断", () => {
  const host = machine("host", { isHost: true, workspace: true });
  for (const status of ["pending", "confirm"] as const) {
    const pending = { ...bot, workspace: { id: "workspace-helper", status } };
    assert.equal(canMoveWorkspace(pending, host), true);
    assert.ok(workspaceProblem(pending)?.includes("高级设置"));
    assert.equal(workspaceMood(pending), "offline");
    assert.equal(botMentionCandidate(pending, host).online, false);
  }
  assert.equal(workspaceStatus({}), "unavailable");
  assert.equal(workspaceMood({ ...bot, running: true }), "working");
  assert.equal(workspaceProblem(bot), undefined);
});
