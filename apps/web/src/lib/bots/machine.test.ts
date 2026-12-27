import assert from "node:assert/strict";
import { test } from "node:test";
import type { Machine } from "@minibot/protocol/api";
import { botLook, chatMachines, machineChoices, newBotMachine, NO_MACHINE } from "./machine.ts";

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

const host = machine("h", "主机", { isHost: true });
const away = machine("a", "backup-01", { online: false });

test("新建时只有在线主机才隐藏选择框，多台时预选主机，保留指定机器和先不安排", () => {
  assert.deepEqual(newBotMachine([host]), { value: "h", hidden: true, removed: false });
  assert.equal(newBotMachine([{ ...host, online: false }]).hidden, false);
  assert.equal(newBotMachine([away, host]).hidden, false);
  assert.equal(newBotMachine([away, host]).value, "h");
  assert.equal(newBotMachine([away, host], "a").value, "a");
  assert.equal(newBotMachine([host], NO_MACHINE).value, NO_MACHINE);
  assert.equal(newBotMachine([host], NO_MACHINE).hidden, false);
});

test("机器还没取到、未注册主机或选中的机器被移除，都不能无意间提交", () => {
  assert.equal(newBotMachine(undefined).value, "");
  assert.equal(newBotMachine(undefined, NO_MACHINE).value, "");
  assert.equal(newBotMachine([]).value, "");
  assert.equal(newBotMachine([], NO_MACHINE).value, NO_MACHINE);
  assert.equal(newBotMachine([away]).value, "");
  assert.deepEqual(newBotMachine([host], "gone"), { value: "", hidden: false, removed: true });
});

test("对话里只有一台在线机器时可直接安排，多台时展示列表，不能选离线机器", () => {
  const bot = { running: false };
  assert.equal(chatMachines([host], bot).direct, host);
  assert.equal(chatMachines([], bot).available, false);
  assert.equal(chatMachines([away], bot).available, false);
  assert.equal(chatMachines([away], bot).direct, undefined);
  const choices = chatMachines([host, away], bot);
  assert.equal(choices.direct, undefined);
  assert.equal(choices.canChoose(away), false);
  assert.equal(choices.canChoose(host), true);
});

test("保留当前机器，即使离线也不能直接替换，执行中不能换机", () => {
  const bot = { machineId: "a", running: false };
  assert.equal(chatMachines([host, away], bot).current, away);
  assert.equal(chatMachines([host], bot).direct, undefined);
  assert.equal(chatMachines([host], { ...bot, machineId: "h" }).canChoose(host), false);
  assert.equal(chatMachines([host, away], { ...bot, running: true }).canChoose(host), false);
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
