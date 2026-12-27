import assert from "node:assert/strict";
import { test } from "node:test";
import type { DeviceRequest, Part, Routine } from "@minibot/protocol/api";
import { splitWork } from "#lib/chats/work-log.ts";
import {
  deviceTextPreview,
  grantDestinationKey,
  pairingCommand,
  requestForPart,
  routineDeviceTriggers,
} from "./devices.ts";

const request: DeviceRequest = {
  id: "read",
  version: "7".repeat(64),
  deviceId: "mac",
  deviceName: "我的 Mac",
  botId: "bot",
  botName: "团队助手",
  chatId: "chat",
  chatName: "采购",
  memberId: "requester",
  memberName: "发起人",
  memberEmail: "lin@example.com",
  machineId: "host",
  machineName: "主机",
  model: "example/model",
  target: "/private/data/sales.xlsx",
  operation: { action: "read", path: "sales.xlsx" },
  expiresAt: 1000,
};

test("只用当前成员待确认列表里与对话、请求 id、等待状态都一致的详情", () => {
  const pending = { id: request.id, status: "waiting" } as const;
  assert.equal(requestForPart([request], pending, "chat"), request);
  assert.equal(requestForPart([], pending, "chat"), undefined);
  assert.equal(requestForPart(undefined, pending, "chat"), undefined);
  assert.equal(requestForPart([request], pending, "other"), undefined);
  assert.equal(requestForPart([request], { ...pending, status: "executing" }, "chat"), undefined);
  assert.equal(requestForPart([request], { ...pending, id: "other" }, "chat"), undefined);
});

test("设备操作留在正文位置，不进入能展开工具参数和输出的工作步骤", () => {
  const tool: Part = {
    kind: "tool",
    tool: "device",
    state: "running",
    id: "call",
    target: "私有路径",
    device: { id: request.id, status: "waiting" },
  };
  const other: Part = { kind: "tool", tool: "read", state: "ok", id: "file", target: "工作目录" };
  const query: Part = { kind: "tool", tool: "device", state: "ok", id: "query", target: "" };
  const parts = [other, tool, query];
  assert.deepEqual(splitWork(parts).steps, [other]);
  assert.deepEqual(
    splitWork(parts).body.map(({ index }) => index),
    [1, 2],
  );
});

test("配对命令引用服务器地址，配对码与终端命令独立", () => {
  assert.equal(
    pairingCommand("https://mini.example.org").command,
    "minibot runner device --server https://mini.example.org --root /专用绝对目录 --allow read,disk --name 我的Mac",
  );
  assert.equal(
    pairingCommand("https://mini.example.org/sub-path?q='team'").command,
    `minibot runner device --server 'https://mini.example.org/sub-path?q='"'"'team'"'"'' --root /专用绝对目录 --allow read,disk --name 我的Mac`,
  );
});

test("安装组件时先核对应用范围，没有配对地址时不显示设备命令", () => {
  assert.deepEqual(pairingCommand(undefined), {});
  assert.deepEqual(pairingCommand(undefined, "computer", "com.apple.TextEdit"), {});
  assert.ok(pairingCommand(undefined, "computer", "TextEdit").error);
});

test("切换配对范围时，仅生成当前范围的参数", () => {
  const serverUrl = "https://mini.example.org";
  const apps = " com.apple.TextEdit \r\n\r\ncom.microsoft.Word";
  const computer = pairingCommand(serverUrl, "computer", apps);
  assert.equal(
    computer.command,
    "minibot runner device --server https://mini.example.org --root /专用绝对目录 --allow computer --computer-app com.apple.TextEdit --computer-app com.microsoft.Word --name 我的Mac",
  );
  assert.equal(
    pairingCommand(serverUrl, "read,disk", apps).command,
    pairingCommand(serverUrl).command,
  );
  const fiveApps = Array.from({ length: 5 }, (_, index) => `org.example.App${index}`);
  assert.ok(pairingCommand(serverUrl, "computer", fiveApps.join("\n")).command);
  assert.match(
    pairingCommand(serverUrl, "computer", "-example.App").command ?? "",
    /--computer-app=-example\.App/,
  );
});

test("空列表、重复、超限和非法应用标识均无可复制命令", () => {
  const invalid = [
    "",
    "  \n",
    "com.apple.TextEdit\n com.apple.TextEdit",
    Array.from({ length: 6 }, (_, index) => `org.example.App${index}`).join("\n"),
    "TextEdit",
    "com.apple.TextEdit; open Calculator",
    "com.apple.TextEdit\n--allow command",
    "org.example." + "a".repeat(128),
  ];
  for (const apps of invalid) {
    const result = pairingCommand("https://mini.example.org", "computer", apps);
    assert.equal(result.command, undefined);
    assert.ok(result.error);
  }
});

test("例行任务只可选择存在的触发方式，手动授权不依赖启停", () => {
  const routine: Routine = {
    id: "routine",
    name: "日报",
    instruction: "汇总",
    botId: "bot",
    chatId: "chat",
    enabled: false,
    count: 1,
  };
  assert.deepEqual(routineDeviceTriggers(routine), ["manual"]);
  assert.deepEqual(
    routineDeviceTriggers({
      ...routine,
      schedule: { kind: "once", at: 5000, timezone: "UTC" },
      webhook: "https://mini.example.org/hook/token",
    }),
    ["schedule", "manual", "webhook"],
  );
});

test("授权选项随当前接收方变化，显式模型不受团队默认模型调整的影响", () => {
  const bot = {
    id: "bot",
    name: "助手",
    chatId: "chat",
    prompt: "",
    memory: "",
    thinking: "high",
    running: false,
    machineId: "server-a",
  } as const;
  const key = grantDestinationKey(bot, "a/b");
  assert.notEqual(grantDestinationKey(bot, "a/c"), key);
  assert.notEqual(grantDestinationKey({ ...bot, machineId: "server-b" }, "a/b"), key);
  assert.notEqual(grantDestinationKey({ ...bot, id: "other" }, "a/b"), key);
  assert.equal(grantDestinationKey({ ...bot, model: "a/b" }, "a/c"), key);
});

test("写入内容含不可见指令时，审批人能核对转义文本且可还原完整原文", () => {
  assert.equal(deviceTextPreview("正常文本\n\t第二行"), undefined);
  for (const text of ["\u202e.txt", "x\u0000y", "\u200babc", "\r\n", " \n\t ", "x\u{e0001}y"]) {
    const preview = deviceTextPreview(text);
    assert.ok(preview);
    assert.doesNotMatch(preview, /[\p{Cc}\p{Cf}]/u);
    assert.equal(JSON.parse(preview), text);
  }
});
