/** 设备只执行当前连接上预检过的操作。取消可以与文件操作、命令和上传并行到达。 */
import { request as httpRequest } from "node:http";
import { request as httpsRequest } from "node:https";
import type { DeviceClientMessage, DeviceOutcome, DeviceServerMessage } from "@minibot/protocol";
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
  | Extract<DeviceServerMessage, { type: "device.cancel" | "device.query" }>;
type Prepared = {
  digest: string;
  expiresAt: number;
  abort: AbortController;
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
}: Prepare | Execute): string {
  return deviceDigest([operationId, deviceId, policyVersion, scope, expiresAt, operation]);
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
) {
  const prepared = new Map<string, Prepared>();
  const running = new Map<string, AbortController>();
  let stopped = false;

  function available(): boolean {
    return !stopped && !state.isRevoked(deviceId);
  }

  function sendResult(operationId: string, outcome: DeviceOutcome): void {
    if (available()) send({ type: "device.result", operationId, outcome });
  }

  function cancel(operationId: string): void {
    prepared.get(operationId)?.abort.abort();
    prepared.delete(operationId);
    running.get(operationId)?.abort();
    state.markCancelled(deviceId, operationId);
  }

  function cleanup(): void {
    for (const [id, item] of prepared) {
      if (item.expiresAt <= Date.now()) {
        item.abort.abort();
        prepared.delete(id);
      }
    }
  }

  function validate(message: Prepare | Execute): void {
    if (message.deviceId !== deviceId || message.policyVersion !== local.policy.version)
      throw new DeviceFailure("invalid");
    if (!local.policy.capabilities.includes(message.operation.action))
      throw new DeviceFailure("denied");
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
      const item: Prepared = { digest, expiresAt: message.expiresAt, abort };
      prepared.set(operationId, item);
      try {
        const result = await prepareDeviceOperation(
          local,
          message.operation,
          AbortSignal.any([
            abort.signal,
            AbortSignal.timeout(Math.min(message.expiresAt - Date.now(), 10_000)),
          ]),
        );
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
    const { operationId, scope } = message;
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
      if (
        message.operation.action === "read"
          ? message.uploadToken === undefined
          : message.uploadToken !== undefined
      ) {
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
      running.set(operationId, abort);
      const signal = AbortSignal.any([
        abort.signal,
        AbortSignal.timeout(Math.min(ttl, maxExecuteMs)),
      ]);
      let outcome: DeviceOutcome;
      try {
        signal.throwIfAborted();
        validate(message);
        if (message.deadline <= Date.now()) throw new DeviceFailure("expired");
        outcome = await executeDeviceOperation(
          local,
          message.operation,
          message.fingerprint,
          message.deadline,
          signal,
          async (bytes) => {
            if (!available()) throw new DeviceFailure("cancelled");
            if (message.deadline <= Date.now()) throw new DeviceFailure("expired");
            await upload(origin, operationId, message.uploadToken!, bytes, signal);
          },
        );
        signal.throwIfAborted();
      } catch (error) {
        outcome =
          error instanceof DeviceFailure && !signal.aborted
            ? { kind: "error", code: error.code }
            : { kind: "unknown" };
      } finally {
        running.delete(operationId);
      }
      state.complete(deviceId, operationId, { scope, digest, outcome });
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
          await prepare(message);
          break;
        case "device.execute":
          await execute(message);
          break;
        case "device.cancel":
          cancel(message.operationId);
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
    stop(): void {
      stopped = true;
      for (const item of prepared.values()) item.abort.abort();
      for (const abort of running.values()) abort.abort();
      prepared.clear();
    },
  };
}
