/** Electron 私有设备进程，只有启动它的主进程可发起连接、确认和停止。 */
import { randomUUID } from "node:crypto";
import { homedir } from "node:os";
import { join } from "node:path";
import {
  desktopDeviceBrowser,
  desktopDeviceComponent,
  runDesktopDevice,
} from "@minibot/runner/device";
import {
  browserReviewSchema,
  workerDecisionSchema,
  workerRequestSchema,
  type WorkerReply,
  type WorkerRequest,
} from "./device-contract.ts";

const port = process.parentPort;
if (!port) throw new Error("设备进程需要应用私有端口。");

const controller = new AbortController();
let started = false;
let finished = false;
let confirm: ((approved: boolean) => void) | undefined;
const stop = () => {
  controller.abort();
  confirm?.(false);
};
process.on("SIGTERM", stop);

function send(message: WorkerReply) {
  port.postMessage(message);
}

let decision: { requestId: string; resolve: (approved: boolean) => void } | undefined;

async function requestDecision(
  request: Omit<Extract<WorkerReply, { kind: "review" }>, "requestId"> | { kind: "browser.save" },
  signal: AbortSignal,
) {
  const lifetime = AbortSignal.any([signal, controller.signal, AbortSignal.timeout(180_000)]);
  if (decision || lifetime.aborted) return false;
  const requestId = randomUUID();
  const cancel = () => {
    decision?.resolve(false);
    send({ kind: "review.cancel", requestId });
  };
  try {
    return await new Promise<boolean>((resolve) => {
      decision = { requestId, resolve };
      lifetime.addEventListener("abort", cancel, { once: true });
      send({ ...request, requestId });
    });
  } finally {
    lifetime.removeEventListener("abort", cancel);
    decision = undefined;
  }
}

async function run(input: WorkerRequest): Promise<void> {
  const { signal } = controller;
  try {
    if (input.kind === "component") {
      const message = await desktopDeviceComponent(input.name, input.action, signal);
      send({ kind: "done", result: "ok", message });
      return;
    }
    const device = input.device;
    const home = join(homedir(), ".minibot-desktop-devices", device.slotId);
    if (input.kind === "browser") {
      if (!device.settings.browserSites?.includes(input.site)) throw new Error();
      await desktopDeviceBrowser({
        home,
        origin: device.origin,
        deviceId: device.deviceId,
        ownerId: device.ownerId,
        site: input.site,
        action: input.action,
        signal,
        confirmSave: (operation = signal) => requestDecision({ kind: "browser.save" }, operation),
      });
      send({ kind: "done", result: "ok" });
      return;
    }
    const result = await runDesktopDevice({
      ...device.settings,
      origin: device.origin,
      root: device.root,
      ownerId: device.ownerId,
      deviceId: device.deviceId,
      home,
      revoke: device.status === "revoking",
      ...(device.policyVersion && { policyVersion: device.policyVersion }),
      ...(input.pairCode && { pairCode: input.pairCode }),
      ...(device.disabledComponents && { disabledComponents: device.disabledComponents }),
      reviewBrowser: (review: unknown, operation: AbortSignal) => {
        const checked = browserReviewSchema.safeParse(review);
        return checked.success
          ? requestDecision({ kind: "review", review: checked.data }, operation)
          : Promise.resolve(false);
      },
      signal,
      confirm: (owner, policyVersion) =>
        new Promise((resolve) => {
          if (signal.aborted) return resolve(false);
          confirm = resolve;
          send({ kind: "confirm", ...owner, policyVersion });
        }),
      ready: () => send({ kind: "ready" }),
    });
    send({ kind: "done", result });
  } catch (error) {
    const message =
      error instanceof Error &&
      (error.constructor.name === "DeviceSetupError" || error.constructor.name === "ComponentError")
        ? error.message
        : "本机组件或设备启动检查失败。请核对目录权限、组件和系统版本。";
    send({ kind: "done", result: signal.aborted ? "stopped" : "error", message });
  }
}

port.on("message", ({ data }: { data: unknown }) => {
  if (data === "finish" && finished) {
    process.exit(0);
  }
  if (data === "stop") {
    stop();
    return;
  }
  if (data === "confirm" || data === "decline") {
    const done = confirm;
    confirm = undefined;
    done?.(data === "confirm" && !controller.signal.aborted);
    return;
  }
  const response = workerDecisionSchema.safeParse(data);
  if (response.success) {
    if (decision?.requestId === response.data.requestId)
      decision.resolve(response.data.approved && !controller.signal.aborted);
    return;
  }
  const parsed = workerRequestSchema.safeParse(data);
  if (started || !parsed.success) {
    stop();
    return;
  }
  started = true;
  void run(parsed.data).finally(() => {
    // 确认主进程已经收到回执后退出；主进程异常关闭时也不等待永久确认。
    finished = true;
    setTimeout(() => process.exit(0), 1000);
  });
});
