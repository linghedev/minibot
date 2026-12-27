/** 用假驱动验证设备预检、本机驱动确认、单次帧和断线清理。 */
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { mkdtemp, realpath, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import type { ComputerAction, DeviceClientMessage, DeviceServerMessage } from "@minibot/protocol";
import {
  ComputerFailure,
  type ComputerDriver,
  type LocalFrame,
  type LocalWindow,
} from "#capabilities/computer/index.ts";
import { deviceComputer } from "./computer.ts";
import { deviceOperations } from "./operations.ts";
import { deviceState } from "./state.ts";

const appId = "com.apple.TextEdit";
const owner = "owner";
const access = {
  memberId: owner,
  ownerId: owner,
  memberName: "小林",
  botName: "团队助手",
  chatName: "团队助手",
  model: "faux/图像",
};
const window: LocalWindow = {
  pid: 42,
  identity: "/Applications/TextEdit.app",
  windowId: "21",
  bounds: [20, 30, 100, 80],
};
const png = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVQIW2Nk+M/wHwAEAQH/IKkCkgAAAABJRU5ErkJggg==",
  "base64",
);
const frame: LocalFrame = {
  digest: "b".repeat(64),
  axDigest: "c".repeat(64),
  width: 1,
  height: 1,
  mime: "image/png",
  inputs: ["5"],
};

const deadline = () => Date.now() + 5000;

test("同一窗口由一个任务占用，改标题不能换任务，结束或超时释放", async (t) => {
  t.mock.timers.enable({ apis: ["Date"] });
  const device = deviceComputer(
    [appId],
    () => owner,
    async () => ({ kind: "window", window }),
  );
  const observe = instruction({ kind: "observe" });
  const another = instruction({ kind: "observe" });
  const signal = new AbortController().signal;
  async function open(step: typeof observe) {
    return device.execute(step, device.prepare(step).fingerprint, deadline(), signal, async () =>
      assert.fail(),
    );
  }
  await open(observe);
  assert.throws(() => device.prepare(another), /limit/);
  await assert.rejects(
    open({ ...another, operation: { ...another.operation, window: "新标题" } }),
    /limit/,
  );
  device.close(observe.computerContext);
  await open(another);
  t.mock.timers.tick(181_000);
  await open(observe);
  device.stop();
});

function instruction(step: ComputerAction["step"], computerContext = randomUUID()) {
  return {
    operationId: randomUUID(),
    scope: "a".repeat(64),
    computerContext,
    computerAccess: access,
    operation: { action: "computer" as const, appId, window: "便签.txt", step },
  };
}

test("授权核对同一所有者、应用和窗口，调用前消耗帧且二进制只用于上传", async () => {
  const invoked: string[] = [];
  const driver: ComputerDriver = async ({ step }, bound, _signal, actor) => {
    assert.deepEqual(actor, access);
    invoked.push(step.kind);
    if (step.kind === "observe") return { kind: "window", window };
    assert.deepEqual(bound.window, window);
    if (step.kind === "screenshot") return { kind: "image", frame, bytes: png };
    assert.deepEqual(bound.frame, frame);
    return { kind: "dispatched" };
  };
  const device = deviceComputer([appId], () => owner, driver);
  const observe = instruction({ kind: "observe" });
  assert.throws(
    () =>
      device.prepare({
        ...observe,
        computerAccess: { ...access, memberId: "other" },
      }),
    /denied/,
  );
  const pre = device.prepare(observe);
  assert.equal(invoked.length, 0);
  const signal = new AbortController().signal;
  await assert.rejects(
    device.execute(
      { ...observe, operationId: randomUUID() },
      pre.fingerprint,
      deadline(),
      signal,
      async () => assert.fail(),
    ),
    /changed/,
  );
  const observed = await device.execute(observe, pre.fingerprint, deadline(), signal, async () =>
    assert.fail(),
  );
  assert.equal(observed.kind, "computer-window");
  const screenshot = instruction(
    { kind: "screenshot", windowId: observed.windowId, destination: "model" },
    observe.computerContext,
  );
  assert.throws(() => device.prepare({ ...screenshot, computerContext: randomUUID() }), /changed/);
  assert.throws(
    () =>
      device.prepare({
        ...screenshot,
        operation: { ...screenshot.operation, appId: "com.apple.Finder" },
      }),
    /denied/,
  );
  const bytes: Buffer[] = [];
  const picture = await device.execute(
    screenshot,
    device.prepare(screenshot).fingerprint,
    deadline(),
    signal,
    async (buffer) => {
      bytes.push(buffer);
    },
  );
  assert.deepEqual(bytes, [png]);
  assert.equal(picture.kind, "computer-image");
  assert.equal(picture.width, 1);
  assert.deepEqual(picture.inputs, ["5"]);

  const click = instruction(
    { kind: "click", frameId: picture.frameId, x: 0, y: 0 },
    observe.computerContext,
  );
  assert.throws(
    () =>
      device.prepare({
        ...click,
        operation: {
          ...click.operation,
          step: { kind: "input", frameId: picture.frameId, elementId: "8", text: "正文" },
        },
      }),
    /denied/,
  );
  assert.deepEqual(
    await device.execute(click, device.prepare(click).fingerprint, deadline(), signal, async () =>
      assert.fail(),
    ),
    { kind: "ok" },
  );
  assert.throws(() => device.prepare(click), /changed/);
  assert.deepEqual(invoked, ["observe", "screenshot", "click"]);
  device.close(observe.computerContext);
  assert.throws(() => device.prepare(screenshot), /changed/);
});

test("设备拒绝、过期和连接关闭后清掉临时编号，回执只含去重信息", async (t) => {
  const home = await mkdtemp(join(await realpath(tmpdir()), "minibot-cua-test-"));
  t.after(() => rm(home, { recursive: true, force: true }));
  t.mock.timers.enable({ apis: ["Date"] });
  const deviceId = randomUUID();
  const policy = {
    version: "e".repeat(64),
    root: home,
    capabilities: ["computer"] as ["computer"],
    computerApps: [appId],
  };
  const state = deviceState(home);
  const sent: DeviceClientMessage[] = [];
  let calls = 0;
  let approve: boolean | undefined = true;
  let prompt: (() => void) | undefined;
  const local = deviceComputer(
    [appId],
    () => owner,
    async (_action, _expected, signal) => {
      if (approve === false) throw new ComputerFailure("denied");
      if (approve === undefined) {
        await new Promise<void>((resolve) => {
          signal.addEventListener("abort", () => resolve(), { once: true });
          prompt?.();
        });
        signal.throwIfAborted();
      }
      calls++;
      return { kind: "window", window };
    },
  );
  const device = deviceOperations(
    "http://127.0.0.1:1",
    deviceId,
    { policy, rootIdentity: [] },
    state,
    (item) => sent.push(item),
    local,
  );
  async function preflight(initial = instruction({ kind: "observe" })) {
    const pre = {
      type: "device.prepare",
      deviceId,
      policyVersion: policy.version,
      expiresAt: Date.now() + 5000,
      ...initial,
    } satisfies DeviceServerMessage;
    await device.receive(pre);
    const result = sent.pop();
    assert.ok(result?.type === "device.prepared" && result.ok);
    return {
      ...pre,
      type: "device.execute",
      fingerprint: result.fingerprint,
      deadline: pre.expiresAt,
    } as const;
  }
  const observe = await preflight();
  await device.receive(observe);
  const result = sent.pop();
  assert.ok(result?.type === "device.result" && result.outcome.kind === "computer-window");
  const screenshot = instruction(
    { kind: "screenshot", windowId: result.outcome.windowId, destination: "model" },
    observe.computerContext,
  );
  assert.deepEqual(state.receipt(deviceId, observe.operationId)?.outcome, { kind: "unknown" });
  await device.receive(observe);
  assert.deepEqual(sent.pop(), {
    type: "device.result",
    operationId: observe.operationId,
    outcome: { kind: "unknown" },
  });
  assert.equal(calls, 1);

  const capture = await preflight(screenshot);
  approve = false;
  await device.receive({ ...capture, uploadToken: "a".repeat(43) });
  assert.deepEqual(sent.pop(), {
    type: "device.result",
    operationId: capture.operationId,
    outcome: { kind: "error", code: "denied" },
  });
  assert.throws(() => local.prepare({ ...screenshot, operationId: randomUUID() }), /changed/);

  approve = true;
  const uncertain = await preflight();
  t.mock.timers.tick(5001);
  await device.receive(uncertain);
  assert.deepEqual(sent.pop(), {
    type: "device.result",
    operationId: uncertain.operationId,
    outcome: { kind: "error", code: "expired" },
  });
  assert.equal(calls, 1);

  approve = undefined;
  const pending = await preflight();
  const prompted = new Promise<void>((resolve) => {
    prompt = resolve;
  });
  const running = device.receive(pending);
  await prompted;
  device.stop();
  await running;
  assert.equal(sent.length, 0);
  assert.equal(calls, 1);
});
