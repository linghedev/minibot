/**
 * 电脑窗口和截图帧只在任务内存中登记。每个任务同时核对一台设备的一个窗口。
 * 设备单独复核相同的引用，取消时两边都释放它们。
 */
import { randomUUID } from "node:crypto";
import {
  COMPUTER_FRAME_MS,
  COMPUTER_WINDOW_MS,
  type ComputerAction,
  type DeviceOutcome,
} from "@minibot/protocol";
import { AppError } from "#core/errors.ts";
import type { CallSource } from "#core/hub/hub.ts";

type Image = Extract<DeviceOutcome, { kind: "computer-image" }>;

/** 服务端给当前任务分配的临时编号，随每次操作发给设备。 */
export type ComputerScope = {
  id: string;
  jobId: string;
  toolCallId: string;
  machineId: string;
  deviceId: string;
  ownerId: string;
  appId: string;
  window: string;
  busy: boolean;
  selection?: { id: string; expiresAt: number };
  frame?: {
    image: Image;
    expiresAt: number;
    delivery?: { digest: string; sent: boolean };
  };
  timer?: NodeJS.Timeout;
};

const changed = () => new AppError("conflict", "电脑窗口或截图帧已失效，请重新核对窗口");

/** 在持有任务的调用队列时认领引用。每张帧只可提交一次，并需先由原调用领取。 */
export function createComputerScopes(close: (scope: ComputerScope) => void) {
  const jobs = new Map<string, ComputerScope>();
  const current = (scope: ComputerScope) => jobs.get(scope.jobId) === scope;

  function discard(scope: ComputerScope) {
    if (!current(scope)) return;
    jobs.delete(scope.jobId);
    clearTimeout(scope.timer);
    close(scope);
  }

  return {
    current,
    discard,
    clear(predicate: (scope: ComputerScope) => boolean) {
      for (const scope of jobs.values()) if (predicate(scope)) discard(scope);
    },
    claim(
      { jobId, machineId }: CallSource,
      deviceId: string,
      ownerId: string,
      { appId, window, step }: ComputerAction,
      toolCallId: string,
    ) {
      const prior = jobs.get(jobId);
      if (prior?.busy) throw new AppError("conflict", "当前任务已有一步电脑操作正在等待");
      if (step.kind === "observe") {
        if (prior) discard(prior);
        const scope = {
          id: randomUUID(),
          jobId,
          toolCallId,
          machineId,
          deviceId,
          ownerId,
          appId,
          window,
          busy: true,
        };
        jobs.set(jobId, scope);
        return { scope, expiresAt: Infinity };
      }
      const now = Date.now();
      if (
        !prior?.selection ||
        prior.selection.expiresAt <= now ||
        prior.deviceId !== deviceId ||
        prior.ownerId !== ownerId ||
        prior.appId !== appId ||
        prior.window !== window
      )
        throw changed();
      let expiresAt = prior.selection.expiresAt;
      if (step.kind === "screenshot") {
        if (prior.selection.id !== step.windowId) throw changed();
      } else {
        const frame = prior.frame;
        if (
          !frame?.delivery?.sent ||
          frame.expiresAt <= now ||
          frame.image.frameId !== step.frameId ||
          (step.kind === "input"
            ? !frame.image.inputs.includes(step.elementId)
            : step.x >= frame.image.width || step.y >= frame.image.height)
        )
          throw changed();
        expiresAt = Math.min(expiresAt, frame.expiresAt);
      }
      delete prior.frame;
      prior.busy = true;
      prior.toolCallId = toolCallId;
      return { scope: prior, expiresAt };
    },
    advance(scope: ComputerScope, outcome: DeviceOutcome) {
      if (!current(scope) || !scope.busy) throw changed();
      scope.busy = false;
      if (outcome.kind === "computer-window") {
        scope.selection = { id: outcome.windowId, expiresAt: Date.now() + COMPUTER_WINDOW_MS };
        scope.timer = setTimeout(() => discard(scope), COMPUTER_WINDOW_MS).unref();
      } else if (outcome.kind === "computer-image") {
        scope.frame = {
          image: outcome,
          expiresAt: Date.now() + COMPUTER_FRAME_MS,
        };
      }
    },
    deliver<T>(scope: ComputerScope, digest: string, take: () => T): T {
      const frame = scope.frame;
      if (!current(scope) || !frame || frame.delivery || frame.expiresAt <= Date.now())
        throw new AppError("gone", "电脑截图已领取或过期");
      const result = take();
      frame.delivery = { digest, sent: false };
      return result;
    },
    claimImage(
      jobId: string,
      toolCallId: string,
      digest: string,
      mime: string,
      online: (id: string) => boolean,
    ) {
      const scope = jobs.get(jobId);
      const frame = scope?.frame;
      const delivery = frame?.delivery;
      const now = Date.now();
      if (
        scope?.toolCallId !== toolCallId ||
        !scope.selection ||
        scope.selection.expiresAt <= now ||
        !frame ||
        frame.expiresAt <= now ||
        frame.image.mime !== mime ||
        !delivery ||
        delivery.digest !== digest ||
        delivery.sent ||
        !online(scope.deviceId)
      )
        return false;
      delivery.sent = true;
      return true;
    },
  };
}
