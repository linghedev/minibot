/** 校验任务内的设备选择和两个浏览器入口，避免模型通过手写工具参数扩大本次范围。 */
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { test } from "node:test";
import type { CallArgs, TaskDeviceTarget } from "@minibot/protocol";
import { browserFeature } from "./browser.ts";
import { computerFeature } from "./computer.ts";
import { deviceFeature } from "./device.ts";
import type { FeatureContext } from "./features.ts";

function context(deviceTargets?: TaskDeviceTarget[]) {
  const calls: CallArgs["device"][] = [];
  const ctx: FeatureContext = {
    job: {
      type: "job",
      jobId: "job",
      sessionId: "chat",
      token: "test",
      bot: { id: "bot", name: "团队助手", prompt: "" },
      model: { provider: "faux", id: "test", contextWindow: 1000, input: ["text", "image"] },
      teamMemory: "",
      botMemory: "",
      skills: [],
      mcpTools: [],
      attachments: [],
      prompt: "",
      devices: true,
      computer: true,
      deviceTargets,
    },
    capabilities: {
      browser: {
        execute: async () => assert.fail("不得打开工作环境浏览器"),
        close: async () => {},
      },
    },
    serverUrl: "http://127.0.0.1:1",
    async call(name, args) {
      assert.equal(name, "device");
      calls.push(args as CallArgs["device"]);
      return { content: "ok" };
    },
  };
  return { ctx, calls };
}

test("显式选择浏览器时不声明工作环境浏览器，仅工作环境时没有设备或电脑工具", () => {
  const { ctx } = context([{ deviceId: randomUUID(), capabilities: ["browser"] }]);
  assert.deepEqual(browserFeature.tools?.(ctx), []);
  assert.deepEqual(computerFeature.tools?.(ctx), []);
  const workspace = context([]).ctx;
  assert.deepEqual(deviceFeature.tools?.(workspace), []);
  assert.deepEqual(computerFeature.tools?.(workspace), []);
  assert.equal(browserFeature.tools?.(workspace)?.[0]?.name, "browser");
  const auto = context().ctx;
  assert.equal(deviceFeature.tools?.(auto)?.[0]?.name, "device");
  assert.equal(computerFeature.tools?.(auto)?.[0]?.name, "computer");
  assert.equal(browserFeature.tools?.(auto)?.[0]?.name, "browser");
});

test("模型只看到本次允许的设备操作和对应参数，单选电脑操作时只提供专用工具", () => {
  const deviceId = randomUUID();
  const { ctx } = context([{ deviceId, capabilities: ["disk", "office"] }]);
  const tool = deviceFeature.tools?.(ctx)?.[0];
  assert.ok(tool);
  assert.deepEqual(tool.parameters, {
    type: "object",
    additionalProperties: false,
    required: ["action"],
    properties: {
      action: { type: "string", enum: ["list", "disk", "office"] },
      deviceId: { type: "string", description: "list 返回的设备编号，同名时先询问成员" },
      path: {
        type: "string",
        description: "成员明确指定的文件，相对于设备开放目录，不得猜测、扫描或使用绝对路径",
      },
    },
  });
  assert.doesNotMatch(tool.description, /command|git|browser|delete/);
  const computer = context([{ deviceId, capabilities: ["computer"] }]).ctx;
  assert.deepEqual(deviceFeature.tools?.(computer), []);
  assert.equal(computerFeature.tools?.(computer)?.[0]?.name, "computer");
});

test("Runner 在发起请求前同时核对设备及能力，电脑操作不能复用普通设备工具", async () => {
  const a = randomUUID(),
    b = randomUUID();
  const { ctx, calls } = context([
    { deviceId: a, capabilities: ["git", "office"] },
    { deviceId: b, capabilities: ["browser", "computer"] },
  ]);
  const device = deviceFeature.tools?.(ctx)?.[0];
  const computer = computerFeature.tools?.(ctx)?.[0];
  assert.ok(device && computer);
  const git = { action: "git", cwd: ".", op: "status", deviceId: a };
  const step = { appId: "com.apple.TextEdit", window: "文档", step: { kind: "observe" } };
  for (const input of [
    { ...git, deviceId: b },
    { ...git, deviceId: randomUUID() },
    { ...git, toolCallId: "fake" },
    { action: "browser", url: "https://example.com/", deviceId: a },
    { action: "list", capability: "computer" },
    { action: "list", toolCallId: "fake" },
    { action: "computer", deviceId: b, ...step },
  ])
    await assert.rejects(device.execute(input, undefined, "request"));
  await assert.rejects(
    computer.execute({ action: "request", deviceId: a, ...step }, undefined, "request"),
    /范围/,
  );
  assert.equal(calls.length, 0);
  await device.execute(git, undefined, "one");
  await device.execute({ action: "office", deviceId: a, path: "周报.docx" }, undefined, "two");
  await device.execute(
    { action: "browser", deviceId: b, url: "https://example.com" },
    undefined,
    "three",
  );
  await computer.execute({ action: "request", deviceId: b, ...step }, undefined, "four");
  assert.deepEqual(
    calls.map((c) => c.action === "request" && [c.toolCallId, c.deviceId, c.operation.action]),
    [
      ["one", a, "git"],
      ["two", a, "office"],
      ["three", b, "browser"],
      ["four", b, "computer"],
    ],
  );
});
