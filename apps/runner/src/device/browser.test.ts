/** 用本机模拟网页验证两步授权、摘要确认及撤销。不会连接 Server 或启动系统浏览器。 */
import assert from "node:assert/strict";
import { randomBytes, randomUUID } from "node:crypto";
import { readFile, readdir, mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { test, type TestContext } from "node:test";
import { setTimeout } from "node:timers/promises";
import type { DeviceClientMessage, DeviceServerMessage } from "@minibot/protocol";
import { browserFixture } from "#capabilities/browser/device-browser.fixture.ts";
import { clearDeviceBrowser, deviceBrowserRevision } from "#capabilities/browser/index.ts";
import { manageDeviceBrowser, type ReviewBrowser } from "./browser.ts";
import { deviceOperations } from "./operations.ts";
import { createDevicePolicy, type LocalPolicy } from "./policy.ts";
import { deviceState } from "./state.ts";

const browserAccess = {
  ownerId: "me",
  memberId: "me",
  memberName: "成员",
  botName: "团队助手",
  chatName: "助手",
  model: "faux/测试",
};
const origin = "https://team.example.com";
type Prepare = Extract<DeviceServerMessage, { type: "device.prepare" }>;

async function setup(t: TestContext, review?: ReviewBrowser) {
  const fixture = await browserFixture(t);
  const { home, site, python, browserExecutable } = fixture.options;
  const deviceId = randomUUID();
  const state = deviceState(home);
  state.save({
    deviceId,
    origin,
    ownerId: "me",
    ownerName: "成员",
    credential: randomBytes(32).toString("base64url"),
  });
  const local: LocalPolicy = {
    policy: {
      root: fixture.root,
      version: "a".repeat(64),
      capabilities: ["browser"],
      browserSites: [site],
    },
    rootIdentity: [],
    browser: {
      home,
      deviceId,
      python,
      browserExecutable,
      revisions: new Map([[site, await deviceBrowserRevision({ home, site, deviceId })]]),
    },
  };
  const messages: DeviceClientMessage[] = [];
  const device = deviceOperations(
    origin,
    deviceId,
    local,
    state,
    (message) => messages.push(message),
    undefined,
    review,
  );
  t.after(async () => {
    device.stop();
    await device.settled();
  });
  const request = (): Prepare => ({
    operationId: randomUUID(),
    type: "device.prepare",
    deviceId,
    operation: { action: "browser", url: site + "/redirected" },
    policyVersion: local.policy.version,
    scope: "b".repeat(64),
    expiresAt: Date.now() + 60000,
    browserAccess,
  });
  async function prepare() {
    const pending = request();
    await device.receive(pending);
    const reply = messages.pop();
    assert.ok(reply?.type === "device.prepared" && reply.ok, JSON.stringify(reply));
    return {
      ...pending,
      type: "device.execute" as const,
      fingerprint: reply.fingerprint,
      deadline: pending.expiresAt,
    };
  }
  return { ...fixture, home, deviceId, site, device, request, prepare, messages, state };
}

test("设备预检只核对策略，过期站点、异主和无本机确认入口都不打开网页", async (t) => {
  const { device, request, site, runs, home, deviceId, messages } = await setup(t, async () =>
    assert.fail(),
  );
  const valid = request();
  const send = async (data: Prepare, code: string) => {
    await device.receive(data);
    assert.deepEqual(messages.pop(), {
      type: "device.prepared",
      operationId: data.operationId,
      ok: false,
      code,
    });
  };
  await send(
    { ...valid, browserAccess: { ...browserAccess, ownerId: "other", memberId: "other" } },
    "denied",
  );
  await send(
    { ...valid, operation: { action: "browser", url: "https://not-selected.example.com" } },
    "denied",
  );
  await clearDeviceBrowser({ site, home, deviceId });
  await send(valid, "changed");
  assert.deepEqual(await runs(), []);
  const other = await setup(t);
  await other.device.receive(other.request());
  assert.equal(other.messages.at(-1)?.type, "device.prepared");
  assert.match(JSON.stringify(other.messages), /denied/);
});

test("摘录须由本机核准，模型只收一次，同一回执不能再次取得正文", async (t) => {
  const previews: Parameters<ReviewBrowser>[0][] = [];
  const { device, deviceId, site, home, prepare, runs, messages } = await setup(
    t,
    async (input) => {
      previews.push(input);
      return previews.length === 2;
    },
  );
  const pending = await prepare();
  assert.deepEqual(await runs(), []);
  await device.receive({ ...pending, browserAccess: { ...browserAccess, model: "other" } });
  assert.match(JSON.stringify(messages.pop()), /changed/);
  assert.deepEqual(await runs(), []);
  await device.receive(pending);
  assert.deepEqual(messages.pop(), {
    type: "device.result",
    operationId: pending.operationId,
    outcome: { kind: "error", code: "denied" },
  });
  const approved = await prepare();
  await device.receive(approved);
  const { operationId, scope } = approved;
  const text = "待核对的网页摘要";
  assert.deepEqual(previews.at(-1), {
    operationId,
    memberName: "成员",
    botName: "团队助手",
    chatName: "助手",
    model: "faux/测试",
    url: site + "/report",
    text,
  });
  assert.deepEqual(messages.pop(), {
    type: "device.result",
    operationId,
    outcome: { kind: "text", text },
  });
  await device.receive(approved);
  await device.receive({ type: "device.query", operationId, scope });
  assert.equal(previews.length, 2);
  assert.equal(messages.length, 2);
  for (const result of messages)
    assert.deepEqual(result, { type: "device.result", operationId, outcome: { kind: "unknown" } });
  for (const file of await readdir(home)) {
    if (file.startsWith("receipt-" + deviceId))
      assert.doesNotMatch(await readFile(join(home, file), "utf8"), /网页摘要|report|example.com/);
  }
});

test(
  "待发送摘录时断开设备会中止确认，停止过程等到浏览器临时文件清理完毕",
  { timeout: 15000 },
  async (t) => {
    let ready!: () => void;
    let closed = false;
    const reviewing = new Promise<void>((resolve) => {
      ready = resolve;
    });
    const { device, messages, prepare, nthRun } = await setup(t, async (_, signal) => {
      ready();
      await new Promise<void>((resolve) =>
        signal.addEventListener("abort", () => resolve(), { once: true }),
      );
      await setTimeout(10);
      closed = true;
      return true;
    });
    const action = await prepare();
    const job = device.receive(action);
    await reviewing;
    device.stop();
    await device.settled();
    assert.equal(closed, true);
    await job;
    assert.deepEqual(messages, []);
    await assert.rejects(readdir((await nthRun(0)).root), { code: "ENOENT" });
  },
);

test(
  "组件局部停用不改变本机配置身份，独立登录收到撤销标记会关闭",
  { skip: process.platform !== "darwin" || !process.getuid?.(), timeout: 15000 },
  async (t) => {
    const { root, home, deviceId, site, options, state, nthRun, stall } = await setup(t);
    const directory = join(root, "orders");
    await mkdir(directory, { mode: 0o700 });
    const env = process.env;
    const saved = { ...env };
    t.after(() => {
      process.env = saved;
    });
    process.env = {
      ...env,
      MINIBOT_BROWSER_PYTHON: options.python,
      MINIBOT_BROWSER_EXECUTABLE: options.python,
    };
    const profile = await createDevicePolicy(
      directory,
      ["browser", "disk"],
      deviceId,
      undefined,
      [site],
      home,
    );
    const disabled = await createDevicePolicy(
      directory,
      ["browser", "disk"],
      deviceId,
      undefined,
      [site],
      home,
      ["browser"],
    );
    assert.deepEqual(disabled.policy.capabilities, ["disk"]);
    assert.equal(disabled.policy.browserSites, undefined);
    assert.equal(disabled.configurationVersion, profile.configurationVersion);
    assert.notEqual(disabled.policy.version, profile.policy.version);
    await writeFile(stall, "");
    const login = manageDeviceBrowser({
      home,
      deviceId,
      site,
      action: "login",
      signal: t.signal,
      confirmSave: async () => assert.fail(),
    });
    const cancelled = assert.rejects(login);
    await nthRun(0);
    state.markRevoked(deviceId);
    await cancelled;
    await clearDeviceBrowser({ home, deviceId, site });
    const cleared = await createDevicePolicy(
      directory,
      ["browser", "disk"],
      deviceId,
      undefined,
      [site],
      home,
    );
    assert.equal(cleared.configurationVersion, profile.configurationVersion);
    assert.notEqual(cleared.policy.version, profile.policy.version);
  },
);
