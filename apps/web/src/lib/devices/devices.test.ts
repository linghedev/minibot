import assert from "node:assert/strict";
import { test } from "node:test";
import type { DeviceRequest, Part, Routine } from "@minibot/protocol/api";
import { splitWork } from "#lib/chats/work-log.ts";
import {
  deviceBrowserCommand,
  deviceReadNotice,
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
  assert.deepEqual(pairingCommand(undefined, ["computer"], "com.apple.TextEdit"), {});
  assert.ok(pairingCommand(undefined, ["computer"], "TextEdit").error);
});

test("切换配对范围时，仅生成当前范围的参数", () => {
  const serverUrl = "https://mini.example.org";
  const apps = " com.apple.TextEdit \r\n\r\ncom.microsoft.Word";
  const computer = pairingCommand(serverUrl, ["computer"], apps);
  assert.equal(
    computer.command,
    "minibot runner device --server https://mini.example.org --root /专用绝对目录 --allow computer --computer-app com.apple.TextEdit --computer-app com.microsoft.Word --name 我的Mac",
  );
  assert.equal(
    pairingCommand(serverUrl, ["read", "disk"], apps).command,
    pairingCommand(serverUrl).command,
  );
  const fiveApps = Array.from({ length: 5 }, (_, index) => `org.example.App${index}`);
  assert.ok(pairingCommand(serverUrl, ["computer"], fiveApps.join("\n")).command);
  assert.match(
    pairingCommand(serverUrl, ["computer"], "-example.App").command ?? "",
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
    const result = pairingCommand("https://mini.example.org", ["computer"], apps);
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

test("可组合设备能力，关闭浏览器或应用后不会在命令里保留已填内容", () => {
  const url = "https://mini.example.org";
  const scope = ["office", "git", "computer", "browser"] as const;
  const apps = "com.apple.TextEdit";
  const sites = "https://Example.org/\nhttps://docs.example.org:443";
  assert.deepEqual(pairingCommand(undefined, scope, apps, sites), {});
  assert.deepEqual(pairingCommand(url, scope, apps, sites).policy, {
    capabilities: scope,
    computerApps: [apps],
    browserSites: ["https://example.org", "https://docs.example.org"],
  });
  assert.deepEqual(pairingCommand(url, ["disk"], apps, sites).policy, { capabilities: ["disk"] });
  assert.equal(
    pairingCommand(url, scope, apps, sites).command,
    "minibot runner device --server https://mini.example.org --root /专用绝对目录 --allow office,git,computer,browser --computer-app com.apple.TextEdit --browser-site https://example.org --browser-site https://docs.example.org --name 我的Mac",
  );
  assert.equal(
    pairingCommand(url, ["read", "disk"], apps, sites).command,
    pairingCommand(url).command,
  );
  assert.equal(pairingCommand(url, []).field, "scope");
});

test("浏览器网站必须是完整 HTTPS 来源，规范化重复项和命令注入均不可生成配对命令", () => {
  for (const sites of [
    "",
    "https://example.org/\nhttps://EXAMPLE.org",
    "https://example.org/customer",
    "https://example.org?token=private",
    "https://x:y@example.org",
    "https://example.org; echo test",
    "https://example.org\n--allow command",
    "http://example.org",
    "https://*.example.org",
    Array.from({ length: 17 }, (_, i) => `https://${i}.example.org`).join("\n"),
  ]) {
    const result = pairingCommand("https://mini.example.org", ["browser"], "", sites);
    assert.equal(result.command, undefined);
    assert.equal(result.field, "sites");
    assert.ok(result.error);
  }
});

test("登录和清除仅包含目标站点，路径里的空格和引号按单个参数传入", () => {
  for (const action of ["login", "clear"] as const) {
    assert.equal(
      deviceBrowserCommand(
        "https://mini.example.org",
        "/Users/me/O'Hara documents",
        "https://example.org",
        action,
      ),
      `minibot runner device --server https://mini.example.org --root '/Users/me/O'"'"'Hara documents' --browser-site https://example.org --browser-${action} https://example.org`,
    );
  }
});

test("网站持续授权仍需本机逐次确认，文件授权说明保留副本和后续团队可见范围", () => {
  for (const basis of ["once", "grant"] as const) {
    const website = deviceReadNotice("browser", basis);
    assert.match(website, /每次.*Mac.*确认网页摘录/);
    assert.doesNotMatch(website, /自动执行/);
    const file = deviceReadNotice("read", basis);
    assert.match(file, /文件副本.*保留.*工作区/);
    assert.match(file, /隐藏文件名和正文.*团队.*回复.*交付文件.*后续/);
    assert.doesNotMatch(deviceReadNotice("disk", basis), /网页摘录|文件副本/);
  }
  assert.match(deviceReadNotice("browser", "grant"), /跳过.*网页.*审批/);
  assert.match(deviceReadNotice("read", "grant"), /自动执行/);
  assert.doesNotMatch(deviceReadNotice("read", "once"), /自动执行/);
});
