import assert from "node:assert/strict";
import { test } from "node:test";
import type { Machine } from "@minibot/protocol/api";
import { botLook, initialMachine, machineChoices, NO_MACHINE } from "./machine.ts";

const machine = (id: string, name: string, over: Partial<Machine> = {}): Machine => ({
  id,
  name,
  online: true,
  isHost: false,
  os: "linux",
  arch: "x64",
  runnerVersion: "0",
  lastSeenAt: 0,
  running: 0,
  ...over,
});

test("选项：主机在最前面，其余按名称排", () => {
  const list = [
    machine("b", "web-01"),
    machine("a", "backup-01"),
    machine("h", "主机", { isHost: true }),
  ];
  assert.deepEqual(
    machineChoices(list).map((m) => m.id),
    ["h", "a", "b"],
  );
});

test("默认选中：指定的那台，否则主机，都没有时先不安排", () => {
  const list = [machine("a", "backup-01"), machine("h", "主机", { isHost: true })];
  assert.equal(initialMachine(list, "a"), "a");
  assert.equal(initialMachine(list, "gone"), "h");
  assert.equal(initialMachine(list), "h");
  assert.equal(initialMachine([machine("a", "backup-01")]), NO_MACHINE);
});

test("头像：没有机器是空闲、不画圆点；离线是离线；执行中是工作", () => {
  assert.deepEqual(botLook(undefined, false), { mood: "idle" });
  assert.deepEqual(botLook(machine("a", "x", { online: false }), true), {
    mood: "offline",
    presence: "offline",
  });
  assert.deepEqual(botLook(machine("a", "x"), true), { mood: "working", presence: "online" });
  assert.deepEqual(botLook(machine("a", "x"), false), { mood: "idle", presence: "online" });
});
