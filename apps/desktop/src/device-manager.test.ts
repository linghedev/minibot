/** 用临时记录、合成账号及可控设备进程验证窗口操作与迟到回执的竞态。 */
import assert from "node:assert/strict";
import { randomBytes, randomUUID } from "node:crypto";
import { EventEmitter } from "node:events";
import { mkdir, mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { setTimeout as wait } from "node:timers/promises";
import { test, type TestContext } from "node:test";
import type { BrowserWindow, Session } from "electron";
import type { DeviceBridge } from "./bridge.ts";
import type { DeviceRecord, WorkerReply, WorkerRequest } from "./device-contract.ts";
import { createDeviceManager } from "./device-manager.ts";
import type { startDeviceWorker } from "./device-process.ts";
import { readDevices, writeDevice } from "./device-store.ts";

type Dependencies = Parameters<typeof createDeviceManager>[2];
type Done = Extract<WorkerReply, { kind: "done" }>;
type Message = Exclude<WorkerReply, Done>;

async function until(check: () => boolean) {
  for (let round = 0; round < 150; round++) {
    if (check()) return;
    await wait(5);
  }
  throw new Error("等待设备状态超时。");
}

async function fixture(t: TestContext, overrides: Partial<Dependencies> = {}) {
  const folder = await mkdtemp(join(tmpdir(), "minibot-desktop-manager-"));
  const root = join(folder, "root");
  await mkdir(root, { mode: 0o700 });
  await readDevices(folder);
  const origin = "https://example.com";
  const site = { origin, id: randomUUID() };
  const member = { id: randomUUID(), name: "小林", email: "lin@example.test" };
  const stored: DeviceRecord = {
    origin,
    profileId: site.id,
    deviceId: randomUUID(),
    slotId: randomUUID(),
    root,
    ownerId: member.id,
    ownerName: member.name,
    policyVersion: "a".repeat(64),
    status: "enabled",
    settings: {
      name: "我的 Mac",
      capabilities: ["read", "browser", "office"],
      browserSites: ["https://example.org"],
    },
  };
  const workers: {
    request: WorkerRequest;
    respond: (value: Message) => void;
    exit: (result?: Done["result"]) => void;
    stopped: boolean;
    decisions: { requestId: string; approved: boolean }[];
  }[] = [];
  let bridge: DeviceBridge | undefined;
  const session = { cookies: new EventEmitter() } as unknown as Session;
  const startWorker: typeof startDeviceWorker = (request, respond) => {
    const terminal = Promise.withResolvers<Done>();
    const entry = {
      request,
      respond,
      exit(result: Done["result"] = "ok") {
        terminal.resolve({ kind: "done", result });
      },
      stopped: false,
      decisions: [] as { requestId: string; approved: boolean }[],
    };
    workers.push(entry);
    if (request.kind === "connect" && request.device.status !== "revoking") {
      queueMicrotask(() =>
        respond(
          request.pairCode
            ? {
                kind: "confirm",
                policyVersion: stored.policyVersion!,
                ownerId: member.id,
                ownerName: member.name,
              }
            : { kind: "ready" },
        ),
      );
    }
    if (request.kind === "connect" && request.device.status === "revoking")
      queueMicrotask(() => entry.exit("offline"));
    if (request.kind === "component" && request.action !== "install")
      queueMicrotask(() => entry.exit());
    return {
      done: terminal.promise,
      decide(requestId, approved) {
        entry.decisions.push({ requestId, approved });
      },
      confirm(yes) {
        if (yes) respond({ kind: "ready" });
        else entry.exit("declined");
      },
      stop() {
        entry.stopped = true;
        entry.exit("stopped");
        return terminal.promise;
      },
    };
  };
  let manager: Awaited<ReturnType<typeof createDeviceManager>> | undefined;
  t.after(async () => {
    await manager?.stop();
    await rm(folder, { recursive: true, force: true });
  });
  async function open(existing = true) {
    if (existing) await writeDevice(folder, stored);
    manager = await createDeviceManager(folder, () => {}, {
      dialog: {
        showMessageBox: (async () => ({
          response: 1,
          checkboxChecked: false,
        })) as Dependencies["dialog"]["showMessageBox"],
        showOpenDialog: (async () => ({
          canceled: false,
          filePaths: [root],
        })) as Dependencies["dialog"]["showOpenDialog"],
      },
      locked: false,
      teamSession: () => session,
      currentAccount: async () => member,
      requestPair: async () => randomBytes(32).toString("base64url"),
      startWorker,
      createWindow: (actions) => {
        bridge = actions;
        const events = new EventEmitter();
        return Object.assign(events, {
          isDestroyed: () => false,
          focus() {},
          destroy: () => events.emit("closed"),
        }) as unknown as BrowserWindow;
      },
      reviewBrowser: async () => false,
      ...overrides,
    });
    return manager;
  }
  return { open, member, site, folder, stored, workers, bridge: () => bridge! };
}

test("暂停使迟到的账号复核失效", async (t) => {
  const account = Promise.withResolvers<{ id: string; name: string; email: string }>();
  let checking = false;
  const harness = await fixture(t, {
    currentAccount: () => {
      checking = true;
      return account.promise;
    },
  });
  const manager = await harness.open();
  manager.attach(harness.site);
  await until(() => checking);
  await manager.pause();
  account.resolve(harness.member);
  await wait(25);
  assert.equal(harness.workers.length, 0);
  assert.equal((await readDevices(harness.folder))[0]?.status, "paused");
});

test("配对默认仅自己，显式共享只在首次配对申请一次，暂停和恢复不覆盖网页状态", async (t) => {
  for (const shared of [false, true]) {
    const requests: string[] = [];
    const harness = await fixture(t, {
      shareDevice: async (_session, origin, id, enabled, signal) => {
        assert.equal(origin, harness.site.origin);
        assert.deepEqual(enabled, ["git"]);
        assert.equal(signal.aborted, false);
        requests.push(id);
        return true;
      },
    });
    const manager = await harness.open(false);
    manager.attach(harness.site);
    manager.open();
    const bridge = harness.bridge();
    await bridge.chooseRoot(false);
    const result = await bridge.pair({
      name: "Mac",
      capabilities: ["git"],
      ...(shared && { shared }),
    });
    assert.match(result, /已配对/);
    assert.equal(result.includes("已允许团队"), shared);
    const [record] = await readDevices(harness.folder);
    assert.ok(record);
    assert.deepEqual(record.settings, { name: "Mac", capabilities: ["git"] });
    await manager.pause();
    await bridge.manage("resume");
    await until(() => harness.workers.length === 2);
    assert.deepEqual(requests, shared ? [record.deviceId] : []);
  }
});

test("共享回执丢失时保留配对并提醒核对，拒绝非布尔值的共享选项", async (t) => {
  const harness = await fixture(t, {
    shareDevice: async () => {
      throw new Error("断线");
    },
  });
  const manager = await harness.open(false);
  manager.attach(harness.site);
  manager.open();
  const bridge = harness.bridge();
  await bridge.chooseRoot(false);
  const settings = { name: "Mac", capabilities: ["read"] };
  assert.match(await bridge.pair({ ...settings, shared: "false" }), /完整填写/);
  assert.equal(harness.workers.length, 0);
  assert.match(await bridge.pair({ ...settings, shared: true }), /已配对.*未能确认共享状态/);
  assert.equal((await bridge.view()).enabled, true);
});

test("配对成功回执后落盘失败时关闭设备进程", async (t) => {
  const harness = await fixture(t, {
    write: async (folder, device) => {
      if (device.status === "enabled") throw new Error("磁盘空间不足");
      await writeDevice(folder, device);
    },
  });
  const manager = await harness.open(false);
  manager.attach(harness.site);
  manager.open();
  assert.equal(await harness.bridge().chooseRoot(false), "");
  assert.match(await harness.bridge().pair({ name: "Mac", capabilities: ["read"] }), /失败/);
  assert.equal(harness.workers.length, 1);
  assert(harness.workers[0]?.stopped);
  assert.equal((await readDevices(harness.folder))[0]?.status, "pending");
});

test("离线启动更换团队时保留旧槽位的待撤销记录", async (t) => {
  const harness = await fixture(t);
  const manager = await harness.open();
  await manager.detach(harness.site);
  assert.equal((await readDevices(harness.folder))[0]?.status, "revoking");
  assert.deepEqual(harness.workers[0]?.request, {
    kind: "connect",
    device: { ...harness.stored, status: "revoking" },
  });
});

test("组件安装正忙时菜单仍可暂停并阻止设备恢复", async (t) => {
  const harness = await fixture(t);
  const manager = await harness.open();
  manager.attach(harness.site);
  await until(() => harness.workers.length === 1);
  manager.open();
  const installing = harness.bridge().component("office", "install");
  await until(() => harness.workers.length === 2);
  await manager.pause();
  await installing;
  assert(harness.workers.every((worker) => worker.stopped));
  assert.equal((await readDevices(harness.folder))[0]?.status, "paused");
});

test("停用组件后仅去掉该组件，重新启用后刷新设备范围", async (t) => {
  const harness = await fixture(t);
  const manager = await harness.open();
  manager.attach(harness.site);
  await until(() => harness.workers.length === 1);
  manager.open();
  await harness.bridge().component("office", "disable");
  await until(() => harness.workers.length === 3);
  assert.equal((await readDevices(harness.folder))[0]?.status, "enabled");
  const disabled = harness.workers[2]?.request;
  assert(disabled?.kind === "connect");
  assert.deepEqual(disabled.device.disabledComponents, ["office"]);
  assert(disabled.device.settings.capabilities.includes("read"));
  assert.match(await harness.bridge().component("office", "enable"), /设备页勾选/);
  await until(() => harness.workers.length === 5);
  const enabled = harness.workers[4]?.request;
  assert(enabled?.kind === "connect");
  assert.deepEqual(enabled.device.disabledComponents, []);
});

test("摘录确认显示完整文字并核对网站、接收方和操作中的账号", async (t) => {
  const confirmation = Promise.withResolvers<boolean>();
  const opened = Promise.withResolvers<Parameters<Dependencies["reviewBrowser"]>[0]>();
  const harness = await fixture(t, {
    currentAccount: async () => member,
    reviewBrowser: async (input) => {
      opened.resolve(input);
      return confirmation.promise;
    },
  });
  const original = harness.member;
  let member = original;
  const manager = await harness.open();
  manager.attach(harness.site);
  await until(() => harness.workers.length === 1);
  const worker = harness.workers[0]!;
  const review = {
    url: "https://example.org/page",
    text: "文".repeat(24_000),
    botName: "助理",
    chatName: "订单核对",
    memberName: original.name,
    model: "模型",
    operationId: randomUUID(),
  };
  const foreign = randomUUID();
  worker.respond({
    kind: "review",
    requestId: foreign,
    review: { ...review, url: "https://other.example" },
  });
  assert.deepEqual(worker.decisions, [{ requestId: foreign, approved: false }]);
  const requestId = randomUUID();
  worker.respond({ kind: "review", requestId, review });
  const seen = await opened.promise;
  assert.equal(seen.text, review.text);
  assert.equal(seen.botName, review.botName);
  assert.equal(seen.chatName, review.chatName);
  assert.equal(seen.operationId, review.operationId);
  member = { ...original, id: randomUUID() };
  confirmation.resolve(true);
  await until(() => worker.decisions.length === 2);
  assert.deepEqual(worker.decisions.at(-1), { requestId, approved: false });
});

test("配对回执落盘过程中暂停仍会停止进程并保存暂停状态", async (t) => {
  const started = Promise.withResolvers<void>();
  const release = Promise.withResolvers<void>();
  const harness = await fixture(t, {
    write: async (folder, device) => {
      if (device.status === "enabled") {
        started.resolve();
        await release.promise;
      }
      await writeDevice(folder, device);
    },
  });
  const manager = await harness.open(false);
  manager.attach(harness.site);
  manager.open();
  await harness.bridge().chooseRoot(false);
  const pairing = harness.bridge().pair({ name: "Mac", capabilities: ["read"] });
  await started.promise;
  const paused = manager.pause();
  assert(harness.workers[0]?.stopped);
  release.resolve();
  await paused;
  assert.equal(await pairing, "操作已取消。");
  assert.equal((await readDevices(harness.folder))[0]?.status, "paused");
  assert.equal(harness.workers.length, 1);
});

test("摘录操作取消时清除本机确认并拒绝迟到的同意", async (t) => {
  const confirmation = Promise.withResolvers<boolean>();
  const opened = Promise.withResolvers<AbortSignal>();
  const harness = await fixture(t, {
    reviewBrowser: async (_input, signal) => {
      opened.resolve(signal);
      return confirmation.promise;
    },
  });
  const manager = await harness.open();
  manager.attach(harness.site);
  await until(() => harness.workers.length === 1);
  const worker = harness.workers[0]!;
  const requestId = randomUUID();
  worker.respond({
    kind: "review",
    requestId,
    review: {
      url: "https://example.org/page",
      text: "摘录",
      botName: "助理",
      chatName: "订单核对",
      memberName: harness.member.name,
      model: "模型",
      operationId: randomUUID(),
    },
  });
  const signal = await opened.promise;
  worker.respond({ kind: "review.cancel", requestId });
  assert(signal.aborted);
  confirmation.resolve(true);
  await until(() => worker.decisions.length === 1);
  assert.deepEqual(worker.decisions[0], { requestId, approved: false });
});

test("本机暂停写入失败也不会在当前应用内恢复设备", async (t) => {
  const harness = await fixture(t, {
    write: async (folder, device) => {
      if (device.status === "paused") throw new Error("磁盘空间不足");
      await writeDevice(folder, device);
    },
  });
  const manager = await harness.open();
  manager.attach(harness.site);
  await until(() => harness.workers.length === 1);
  await assert.rejects(manager.pause(), /磁盘空间不足/);
  assert(harness.workers[0]?.stopped);
  manager.wake("screen");
  await wait(25);
  assert.equal(harness.workers.length, 1);
});

test("登录配置保存请求在确认后复核成员，禁止替换另一个账号的配置", async (t) => {
  const saveAnswer = Promise.withResolvers<{ response: number; checkboxChecked: boolean }>();
  const saving = Promise.withResolvers<void>();
  const harness = await fixture(t, {
    currentAccount: async () => member,
    dialog: {
      showOpenDialog: (async () => ({
        canceled: true,
        filePaths: [],
      })) as Dependencies["dialog"]["showOpenDialog"],
      showMessageBox: (async (_parent: unknown, options: { message: string }) => {
        if (options.message === "保存这次网站登录？") {
          saving.resolve();
          return saveAnswer.promise;
        }
        return { response: 1, checkboxChecked: false };
      }) as Dependencies["dialog"]["showMessageBox"],
    },
  });
  let member = harness.member;
  const manager = await harness.open();
  manager.attach(harness.site);
  await until(() => harness.workers.length === 1);
  manager.open();
  const login = harness.bridge().browser("login", "https://example.org");
  await until(() => harness.workers.length === 2);
  const worker = harness.workers[1]!;
  assert(harness.workers[0]?.stopped);
  const requestId = randomUUID();
  worker.respond({ kind: "browser.save", requestId });
  await saving.promise;
  member = { ...member, id: randomUUID() };
  saveAnswer.resolve({ response: 1, checkboxChecked: false });
  await until(() => worker.decisions.length === 1);
  assert.deepEqual(worker.decisions[0], { requestId, approved: false });
  worker.exit();
  await login;
});
