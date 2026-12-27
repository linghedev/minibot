/** 设备的 Git 与 Office 由文件执行器核对本机目标。Office 只把已复核的文件副本交给文档隔离器。 */
import {
  DEVICE_FILE_MAX,
  deviceOutcomeSchema,
  officeExtension,
  officeFormats,
  type DeviceAction,
  type DeviceOutcome,
} from "@minibot/protocol";
import { readOfficeSummary } from "#capabilities/office/index.ts";
import { DeviceFailure, type LocalPolicy } from "./policy.ts";
import { deviceGitProgram, runWorker } from "./process.ts";

type ExtraAction = Extract<DeviceAction, { action: "office" | "git" }>;
const maxText = 24_000;

function active(signal: AbortSignal, deadline = Infinity): void {
  if (signal.aborted) throw new DeviceFailure("cancelled");
  if (deadline <= Date.now()) throw new DeviceFailure("expired");
}

function workerInput(local: LocalPolicy, operation: ExtraAction) {
  if (!local.policy.capabilities.includes(operation.action)) throw new DeviceFailure("denied");
  if (process.platform !== "darwin" || !process.getuid?.() || !process.geteuid?.())
    throw new DeviceFailure("unavailable");
  const relative = operation.action === "office" ? operation.path : operation.cwd;
  if (relative.split("/").some((part) => /^\.minibot-device-/i.test(part)))
    throw new DeviceFailure("denied");
  const scope = { root: local.policy.root, rootIdentity: local.rootIdentity, relative };
  if (operation.action === "git") {
    const gitProgram = deviceGitProgram();
    if (!gitProgram) throw new DeviceFailure("unavailable");
    return { ...scope, action: operation.action, op: operation.op, gitProgram } as const;
  }
  const format = officeFormats.find((item) => item === officeExtension(relative));
  if (!format) throw new DeviceFailure("invalid");
  if (!local.officePython) throw new DeviceFailure("unavailable");
  return {
    ...scope,
    action: operation.action,
    limit: DEVICE_FILE_MAX,
    format,
    python: local.officePython,
  } as const;
}

async function workerReply(
  input: Parameters<typeof runWorker>[0],
  signal: AbortSignal,
): Promise<Record<string, unknown>> {
  const reply = await runWorker(input, signal).catch(() => {
    active(signal);
    throw new DeviceFailure("failed");
  });
  if (!reply || typeof reply !== "object" || Array.isArray(reply))
    throw new DeviceFailure("failed");
  if ("error" in reply) {
    const outcome = deviceOutcomeSchema.safeParse({ kind: "error", code: reply.error });
    throw new DeviceFailure(
      outcome.success && outcome.data.kind === "error" ? outcome.data.code : "failed",
    );
  }
  return reply as Record<string, unknown>;
}

function textOutcome(value: string): DeviceOutcome {
  const text = value.replace(/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/gu, (character) =>
    character === "\n" ? character : "�",
  );
  const marker = "\n（已截断）";
  return {
    kind: "text",
    text:
      text.length > maxText
        ? text.slice(0, maxText - marker.length).replace(/\p{Cs}$/u, "") + marker
        : text,
  };
}

/** 只核对本机策略、目录和目标元数据。文件文本和 Git 仓库内容在执行时才读取。 */
export async function prepareExtraTool(
  local: LocalPolicy,
  operation: ExtraAction,
  signal: AbortSignal,
): Promise<{ target: string; fingerprint: string }> {
  active(signal);
  const { target, fingerprint } = await workerReply(
    { ...workerInput(local, operation), phase: "prepare" },
    signal,
  );
  active(signal);
  if (
    typeof target !== "string" ||
    !target ||
    target.length > 2048 ||
    typeof fingerprint !== "string" ||
    !/^[a-f0-9]{64}$/.test(fingerprint)
  )
    throw new DeviceFailure("failed");
  return { target, fingerprint };
}

/** 复核审批指纹后读取。失败时只返回固定错误码，超时或取消时丢弃结果。 */
export async function executeExtraTool(
  local: LocalPolicy,
  operation: ExtraAction,
  fingerprint: string,
  deadline: number,
  signal: AbortSignal,
): Promise<DeviceOutcome> {
  active(signal, deadline);
  const input = workerInput(local, operation);
  const remaining = Math.min(2_147_483_647, Math.max(1, deadline - Date.now()));
  const executionSignal = AbortSignal.any([signal, AbortSignal.timeout(remaining)]);
  try {
    const reply = await workerReply(
      { ...input, phase: "execute", fingerprint, deadline },
      executionSignal,
    );
    active(signal, deadline);
    if (input.action === "git") {
      if (typeof reply.stdout !== "string") throw new DeviceFailure("failed");
      const empty = input.op === "log" ? "仓库还没有提交。" : "仓库还没有本地分支。";
      return textOutcome(reply.stdout.trimEnd() || empty);
    }
    if (typeof reply.data !== "string") throw new DeviceFailure("failed");
    const bytes = Buffer.from(reply.data, "base64");
    if (bytes.length > DEVICE_FILE_MAX) throw new DeviceFailure("limit");
    const summary = await readOfficeSummary(bytes, input.format, input.python, executionSignal);
    active(signal, deadline);
    return textOutcome(summary);
  } catch (error) {
    active(signal, deadline);
    if (error instanceof DeviceFailure) throw error;
    throw new DeviceFailure("failed");
  }
}
