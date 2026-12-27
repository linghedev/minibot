/** 设备只执行当前连接上预检过的操作。取消可以与文件操作、命令和上传并行到达。 */
import { request as httpRequest } from "node:http";
import { request as httpsRequest } from "node:https";
import {
  COMPUTER_EXECUTE_MS,
  DEVICE_BROWSER_EXECUTE_MS,
  type ComputerAction,
  type DeviceClientMessage,
  type DeviceOutcome,
  type DeviceServerMessage,
} from "@minibot/protocol";
import type { deviceComputer } from "./computer.ts";
import { deviceBrowserTarget, executeDeviceBrowser, prepareDeviceBrowser } from "./browser.ts";
import type { ReviewBrowser } from "./browser.ts";
import { executeExtraTool, prepareExtraTool } from "./extra-tools.ts";
import {
  DeviceFailure,
  deviceDigest,
  executeDeviceOperation,
  prepareDeviceOperation,
  type LocalPolicy,
} from "./policy.ts";
import type { deviceState } from "./state.ts";

type Prepare = Extract<DeviceServerMessage, { type: "device.prepare" }>;
type Execute = Extract<DeviceServerMessage, { type: "device.execute" }>;
type OperationMessage =
  | Prepare
  | Execute
  | Extract<
      DeviceServerMessage,
      { type: "device.cancel" | "device.query" | "device.computer.close" }
    >;
type Prepared = {
  digest: string;
  expiresAt: number;
  abort: AbortController;
  computerContext?: string | undefined;
  result?: { fingerprint: string; target: string };
};
const maxPending = 128;
const maxExecuteMs = 30_000;

function operationDigest({
  operationId,
  deviceId,
  policyVersion,
  scope,
  expiresAt,
  operation,
  browserAccess,
  computerContext,
  computerAccess,
}: Prepare | Execute): string {
  return deviceDigest([
    operationId,
    deviceId,
    policyVersion,
    scope,
    expiresAt,
    operation,
    browserAccess,
    computerContext,
    computerAccess,
  ]);
}

function computerRequest(message: Prepare | Execute, operation: ComputerAction) {
  const { operationId, scope, computerContext, computerAccess } = message;
  if (!computerContext || !computerAccess) throw new DeviceFailure("invalid");
  return { operationId, scope, operation, computerContext, computerAccess };
}

function upload(
  origin: string,
  operationId: string,
  token: string,
  bytes: Buffer,
  signal: AbortSignal,
): Promise<void> {
  const url = new URL("/api/device-transfer/" + operationId, origin);
  const request = url.protocol === "https:" ? httpsRequest : httpRequest;
  return new Promise((resolve, reject) => {
    const outgoing = request(
      url,
      {
        method: "PUT",
        agent: false,
        signal,
        headers: {
          Authorization: "Bearer " + token,
          "Content-Type": "application/octet-stream",
          "Content-Length": bytes.length,
        },
      },
      (response) => {
        response.destroy();
        if (response.statusCode === 204) resolve();
        else reject(new DeviceFailure("failed"));
      },
    );
    outgoing.on("error", reject);
    outgoing.end(bytes);
  });
}

/** 创建当前已鉴权连接的操作控制器。清理会中止全部进行中的动作。 */
export function deviceOperations(
  origin: string,
  deviceId: string,
  local: LocalPolicy,
  state: ReturnType<typeof deviceState>,
  send: (message: DeviceClientMessage) => void,
  computer?: ReturnType<typeof deviceComputer>,
  reviewBrowser?: ReviewBrowser,
) {
  const work = new Set<Promise<void>>();
  const prepared = new Map<string, Prepared>();
  const running = new Map<
    string,
    { abort: AbortController; computerContext?: string | undefined }
  >();
  let stopped = false;

  function available(): boolean {
    return !stopped && !state.isRevoked(deviceId);
  }

  function sendResult(operationId: string, outcome: DeviceOutcome): void {
    if (available()) send({ type: "device.result", operationId, outcome });
  }

  function cancel(operationId: string): void {
    const pending = prepared.get(operationId);
    const current = running.get(operationId);
    pending?.abort.abort();
    prepared.delete(operationId);
    current?.abort.abort();
    const context = pending?.computerContext ?? current?.computerContext;
    if (context) computer?.close(context);
    state.markCancelled(deviceId, operationId);
  }

  function cleanup(): void {
    for (const [id, item] of prepared) {
      if (item.expiresAt <= Date.now()) {
        item.abort.abort();
        prepared.delete(id);
        if (item.computerContext) computer?.close(item.computerContext);
      }
    }
  }

  function validate(message: Prepare | Execute): void {
    if (message.deviceId !== deviceId || message.policyVersion !== local.policy.version)
      throw new DeviceFailure("invalid");
    if (!local.policy.capabilities.includes(message.operation.action))
      throw new DeviceFailure("denied");
    if (message.operation.action === "browser") {
      const owner = state.load();
      if (
        !owner ||
        !reviewBrowser ||
        owner.ownerId !== message.browserAccess?.ownerId ||
        owner.ownerId !== message.browserAccess.memberId ||
        owner.deviceId !== deviceId ||
        owner.origin !== origin ||
        local.browser?.deviceId !== deviceId
      )
        throw new DeviceFailure("denied");
      deviceBrowserTarget(local, message.operation.url);
    }
    if (message.expiresAt <= Date.now()) throw new DeviceFailure("expired");
    if (!available() || state.isCancelled(deviceId, message.operationId))
      throw new DeviceFailure("cancelled");
  }

  async function prepare(message: Prepare): Promise<void> {
    const { operationId } = message;
    try {
      validate(message);
      if (state.receipt(deviceId, operationId)) throw new DeviceFailure("invalid");
      const digest = operationDigest(message);
      const previous = prepared.get(operationId);
      if (previous) {
        if (previous.digest !== digest) throw new DeviceFailure("invalid");
        if (previous.result)
          send({ type: "device.prepared", operationId, ok: true, ...previous.result });
        return;
      }
      if (prepared.size >= maxPending) throw new DeviceFailure("limit");
      const abort = new AbortController();
      const item: Prepared = {
        digest,
        expiresAt: message.expiresAt,
        abort,
        computerContext: message.computerContext,
      };
      prepared.set(operationId, item);
      try {
        const { operation } = message;
        const signal = AbortSignal.any([
          abort.signal,
          AbortSignal.timeout(Math.min(message.expiresAt - Date.now(), 10_000)),
        ]);
        const result =
          operation.action === "computer"
            ? computer?.prepare(computerRequest(message, operation))
            : operation.action === "browser"
              ? await prepareDeviceBrowser(local, operation.url, digest)
              : operation.action === "git" || operation.action === "office"
                ? await prepareExtraTool(local, operation, signal)
                : await prepareDeviceOperation(local, operation, signal);
        if (!result) throw new DeviceFailure("denied");
        validate(message);
        if (abort.signal.aborted) return;
        item.result = result;
        send({ type: "device.prepared", operationId, ok: true, ...result });
      } catch (error) {
        if (prepared.get(operationId) === item) prepared.delete(operationId);
        throw error;
      }
    } catch (error) {
      if (available() && !state.isCancelled(deviceId, operationId)) {
        send({
          type: "device.prepared",
          operationId,
          ok: false,
          code: error instanceof DeviceFailure ? error.code : "failed",
        });
      }
    }
  }

  async function execute(message: Execute): Promise<void> {
    const { operationId, scope, operation, computerContext } = message;
    const digest = deviceDigest(message);
    let existing: ReturnType<typeof state.receipt>;
    try {
      if (message.deviceId !== deviceId) throw new DeviceFailure("invalid");
      existing = state.receipt(deviceId, operationId);
      if (existing) {
        if (existing.digest !== digest || existing.scope !== scope)
          throw new DeviceFailure("invalid");
        if (!running.has(operationId) && !state.isCancelled(deviceId, operationId))
          sendResult(operationId, existing.outcome);
        return;
      }
      validate(message);
      const ttl = message.deadline - Date.now();
      if (ttl <= 0) throw new DeviceFailure("expired");
      if (message.deadline > message.expiresAt) throw new DeviceFailure("invalid");
      const canUpload =
        operation.action === "read" ||
        (operation.action === "computer" && operation.step.kind === "screenshot");
      if (canUpload !== (message.uploadToken !== undefined)) {
        throw new DeviceFailure("invalid");
      }
      const preflight = prepared.get(operationId);
      if (
        !preflight?.result ||
        preflight.digest !== operationDigest(message) ||
        preflight.result.fingerprint !== message.fingerprint
      ) {
        throw new DeviceFailure("changed");
      }
      if (running.size >= maxPending) throw new DeviceFailure("limit");
      state.claim(deviceId, operationId, scope, digest);
      prepared.delete(operationId);
      const abort = new AbortController();
      running.set(operationId, { abort, computerContext });
      const signal = AbortSignal.any([
        abort.signal,
        AbortSignal.timeout(
          Math.min(
            ttl,
            operation.action === "computer"
              ? COMPUTER_EXECUTE_MS
              : operation.action === "browser"
                ? DEVICE_BROWSER_EXECUTE_MS
                : maxExecuteMs,
          ),
        ),
      ]);
      let outcome: DeviceOutcome;
      try {
        signal.throwIfAborted();
        validate(message);
        if (message.deadline <= Date.now()) throw new DeviceFailure("expired");
        const transfer = async (bytes: Buffer) => {
          if (!available() || !message.uploadToken) throw new DeviceFailure("cancelled");
          if (message.deadline <= Date.now()) throw new DeviceFailure("expired");
          await upload(origin, operationId, message.uploadToken, bytes, signal);
        };
        if (operation.action === "computer") {
          if (!computer) throw new DeviceFailure("denied");
          outcome = await computer.execute(
            computerRequest(message, operation),
            message.fingerprint,
            message.deadline,
            signal,
            transfer,
          );
        } else if (operation.action === "browser") {
          if (!message.browserAccess || !reviewBrowser) throw new DeviceFailure("denied");
          outcome = await executeDeviceBrowser(
            local,
            operation.url,
            signal,
            operationId,
            message.browserAccess,
            reviewBrowser,
          );
          validate(message);
        } else if (operation.action === "git" || operation.action === "office") {
          outcome = await executeExtraTool(
            local,
            operation,
            message.fingerprint,
            message.deadline,
            signal,
          );
        } else {
          outcome = await executeDeviceOperation(
            local,
            operation,
            message.fingerprint,
            message.deadline,
            signal,
            transfer,
          );
        }
        signal.throwIfAborted();
      } catch (error) {
        outcome =
          error instanceof DeviceFailure && !signal.aborted
            ? { kind: "error", code: error.code }
            : { kind: "unknown" };
      } finally {
        running.delete(operationId);
      }
      state.complete(deviceId, operationId, {
        scope,
        digest,
        // 私有网页、文档和仓库内容只发给当前连接，断线重查不能再次拿到原文。
        outcome:
          operation.action === "computer" || outcome.kind === "text"
            ? { kind: "unknown" }
            : outcome,
      });
      if (!state.isCancelled(deviceId, operationId) && !abort.signal.aborted)
        sendResult(operationId, outcome);
    } catch (error) {
      sendResult(
        operationId,
        error instanceof DeviceFailure ? { kind: "error", code: error.code } : { kind: "unknown" },
      );
    }
  }

  return {
    async receive(message: OperationMessage): Promise<void> {
      if (!available()) return;
      cleanup();
      switch (message.type) {
        case "device.prepare":
        case "device.execute": {
          const task = message.type === "device.prepare" ? prepare(message) : execute(message);
          work.add(task);
          try {
            await task;
          } finally {
            work.delete(task);
          }
          break;
        }
        case "device.cancel":
          cancel(message.operationId);
          break;
        case "device.computer.close":
          for (const [id, item] of prepared)
            if (item.computerContext === message.computerContext) cancel(id);
          for (const [id, item] of running)
            if (item.computerContext === message.computerContext) cancel(id);
          computer?.close(message.computerContext);
          break;
        case "device.query": {
          let outcome: DeviceOutcome = { kind: "unknown" };
          try {
            const receipt = state.receipt(deviceId, message.operationId);
            if (
              receipt?.scope === message.scope &&
              !state.isCancelled(deviceId, message.operationId)
            )
              outcome = receipt.outcome;
          } catch {
            // 收据损坏时不能确定动作是否已经执行。
          }
          sendResult(message.operationId, outcome);
        }
      }
    },
    async settled(): Promise<void> {
      await Promise.allSettled(work);
    },
    stop(): void {
      stopped = true;
      for (const item of prepared.values()) item.abort.abort();
      for (const { abort } of running.values()) abort.abort();
      computer?.stop();
      prepared.clear();
    },
  };
}
