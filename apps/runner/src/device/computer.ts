/**
 * 设备连接持有窗口和帧编号。预检只查本机策略及已有编号，执行前核对原审批，由本机组件弹窗确认。
 * 一张帧在执行前消耗，失败、撤销或断线时清除窗口和未使用的帧。
 */
import { randomUUID } from "node:crypto";
import {
  COMPUTER_FRAME_MS,
  COMPUTER_IMAGE_MAX,
  COMPUTER_WINDOW_MS,
  computerImageDimensions,
  type ComputerAccess,
  type ComputerAction,
  type DeviceOutcome,
} from "@minibot/protocol";
import {
  ComputerFailure,
  type ComputerDriver,
  type LocalFrame,
  type LocalWindow,
} from "#capabilities/computer/index.ts";
import { DeviceFailure, deviceDigest } from "./policy.ts";

type Instruction = {
  operationId: string;
  scope: string;
  operation: ComputerAction;
  computerContext: string;
  computerAccess: ComputerAccess;
};
type Selection = {
  appId: string;
  title: string;
  windowId: string;
  window: LocalWindow;
  expiresAt: number;
  frame?: { id: string; details: LocalFrame; expiresAt: number };
};
const sensitive = /password|passcode|login secret|one[- ]time code|密码|口令|验证码/i;

/** 每条已配对连接各建一份。只有一个步骤可占用本机终端及电脑组件。 */
export function deviceComputer(
  apps: readonly string[],
  ownerId: () => string | undefined,
  driver: ComputerDriver,
) {
  const selected = new Map<string, Selection>();
  let running: { context: string; abort: AbortController } | undefined;
  let stopped = false;

  function close(context: string) {
    selected.delete(context);
    if (running?.context === context) running.abort.abort();
  }

  function target(message: Instruction) {
    const { computerContext, computerAccess, operation } = message;
    const { step } = operation;
    if (
      stopped ||
      !apps.includes(operation.appId) ||
      computerAccess.memberId !== computerAccess.ownerId ||
      computerAccess.ownerId !== ownerId() ||
      sensitive.test(operation.window)
    )
      throw new DeviceFailure("denied");
    const now = Date.now();
    for (const [id, selection] of selected) if (selection.expiresAt <= now) close(id);
    const window = selected.get(computerContext);
    if (step.kind === "observe") {
      if (window || running?.context === computerContext) throw new DeviceFailure("changed");
      for (const held of selected.values()) {
        if (held.appId === operation.appId && held.title === operation.window)
          throw new DeviceFailure("limit");
      }
      if (selected.size >= 32) throw new DeviceFailure("limit");
      return { expiresAt: Infinity };
    }
    if (!window || operation.appId !== window.appId || operation.window !== window.title)
      throw new DeviceFailure("changed");
    if (step.kind === "screenshot") {
      if (step.windowId !== window.windowId) throw new DeviceFailure("changed");
      return { window, expiresAt: window.expiresAt };
    }
    const frame = window.frame;
    if (!frame || frame.expiresAt <= now || frame.id !== step.frameId)
      throw new DeviceFailure("changed");
    const { details } = frame;
    if (
      step.kind === "input"
        ? !details.inputs.includes(step.elementId)
        : step.x >= details.width || step.y >= details.height
    )
      throw new DeviceFailure("denied");
    return { window, frame: details, expiresAt: Math.min(window.expiresAt, frame.expiresAt) };
  }

  function fingerprint(message: Instruction, binding: ReturnType<typeof target>) {
    return deviceDigest([
      message.operationId,
      message.scope,
      message.computerContext,
      message.computerAccess,
      message.operation,
      binding.window?.window,
      binding.frame,
      binding.expiresAt,
    ]);
  }

  return {
    prepare(message: Instruction) {
      const binding = target(message);
      return { fingerprint: fingerprint(message, binding), target: message.operation.window };
    },
    async execute(
      message: Instruction,
      approvedFingerprint: string,
      deadline: number,
      cancel: AbortSignal,
      upload: (bytes: Buffer) => Promise<void>,
    ): Promise<DeviceOutcome> {
      if (running) throw new DeviceFailure("limit");
      const { computerContext, operation } = message;
      const binding = target(message);
      if (fingerprint(message, binding) !== approvedFingerprint) throw new DeviceFailure("changed");
      const remaining = Math.min(deadline, binding.expiresAt) - Date.now();
      if (remaining <= 0) throw new DeviceFailure("expired");
      if (binding.window) delete binding.window.frame;
      const abort = new AbortController();
      running = { context: computerContext, abort };
      const signal = AbortSignal.any([abort.signal, cancel, AbortSignal.timeout(remaining)]);
      let completed = false;
      try {
        signal.throwIfAborted();
        if (process.stdout.isTTY)
          process.stdout.write("请在本机电脑组件弹窗中核对并确认当前步骤。\n");
        const result = await driver(
          operation,
          { window: binding.window?.window, frame: binding.frame },
          signal,
          message.computerAccess,
        );
        signal.throwIfAborted();
        const { step } = operation;
        let outcome: DeviceOutcome;
        if (step.kind === "observe" && result.kind === "window") {
          // 标题可能在两次观察之间改变，最终只认本机驱动确认的进程及窗口编号。
          for (const held of selected.values()) {
            if (
              held.window.pid === result.window.pid &&
              held.window.windowId === result.window.windowId
            )
              throw new DeviceFailure("limit");
          }
          const windowId = randomUUID();
          selected.set(computerContext, {
            appId: operation.appId,
            title: operation.window,
            windowId,
            window: result.window,
            expiresAt: Date.now() + COMPUTER_WINDOW_MS,
          });
          outcome = { kind: "computer-window", windowId };
        } else if (step.kind === "screenshot" && result.kind === "image" && binding.window) {
          const { bytes, frame } = result;
          const { mime, width, height, inputs } = frame;
          if (bytes.length > COMPUTER_IMAGE_MAX) throw new DeviceFailure("limit");
          const size = computerImageDimensions(mime, bytes);
          if (size?.width !== width || size?.height !== height) throw new DeviceFailure("failed");
          await upload(bytes);
          signal.throwIfAborted();
          const frameId = randomUUID();
          binding.window.frame = {
            id: frameId,
            details: frame,
            expiresAt: Date.now() + COMPUTER_FRAME_MS,
          };
          outcome = {
            kind: "computer-image",
            frameId,
            mime,
            width,
            height,
            inputs,
            size: bytes.length,
          };
        } else if (
          step.kind !== "observe" &&
          step.kind !== "screenshot" &&
          result.kind === "dispatched"
        ) {
          outcome = { kind: "ok" };
        } else {
          throw new Error("电脑操作的结果无法核实。");
        }
        completed = true;
        return outcome;
      } catch (error) {
        if (error instanceof ComputerFailure && !signal.aborted)
          throw new DeviceFailure(error.code);
        throw error;
      } finally {
        running = undefined;
        if (!completed) selected.delete(computerContext);
      }
    },
    close,
    stop() {
      stopped = true;
      running?.abort.abort();
      selected.clear();
    },
  };
}
