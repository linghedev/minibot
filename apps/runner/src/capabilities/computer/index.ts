/**
 * 每个步骤通过一个受限的 Swift 进程执行。原始输出只用于本机协议校验，
 * 只有获批的截图字节能交给设备控制器。
 */
import { createHash } from "node:crypto";
import { addAbortListener } from "node:events";
import { statSync } from "node:fs";
import { stat } from "node:fs/promises";
import { release } from "node:os";
import { isAbsolute } from "node:path";
import {
  COMPUTER_EXECUTE_MS,
  COMPUTER_IMAGE_MAX,
  computerAccessSchema,
  computerActionSchema,
  computerFrameSchema,
  computerImageDimensions,
  type ComputerAccess,
  type ComputerAction,
} from "@minibot/protocol";
import { runProcess, startProcess } from "#runtime/process.ts";
import {
  ComputerFailure,
  type ComputerDriver,
  type LocalFrame,
  type LocalWindow,
} from "./driver.ts";

/** 设备控制器持有本机窗口和帧绑定，测试可以注入同一接口的驱动。 */
export {
  ComputerFailure,
  type ComputerDriver,
  type LocalFrame,
  type LocalWindow,
} from "./driver.ts";

const encodedLimit = Math.ceil(COMPUTER_IMAGE_MAX / 3) * 4;
// JSON 编码器可能将 base64 中的斜线写成两个字节。
const imageResponseLimit = encodedLimit * 2 + 4096;
const invalidResponse = "无法核实电脑组件的响应。";
const hash = /^[a-f0-9]{64}$/;
const frameProbeId = "00000000-0000-0000-0000-000000000000";

function object(value: unknown, keys: readonly string[]): Record<string, unknown> | undefined {
  if (!value || typeof value !== "object" || Array.isArray(value)) return;
  const record = value as Record<string, unknown>;
  if (Object.keys(record).length === keys.length && keys.every((key) => Object.hasOwn(record, key)))
    return record;
}

function bounded(value: unknown, min: number, max: number): value is number {
  return typeof value === "number" && value >= min && value <= max;
}

function localWindow(value: unknown): LocalWindow | undefined {
  const fields = object(value, ["pid", "identity", "windowId", "bounds"]);
  if (!fields) return;
  const { pid, identity, windowId, bounds } = fields;
  if (
    !bounded(pid, 1, 0x7fffffff) ||
    !Number.isInteger(pid) ||
    typeof identity !== "string" ||
    identity.length > 2048 ||
    !/^\/[^\p{Cc}\p{Cf}\p{Zl}\p{Zp}]*$/u.test(identity) ||
    typeof windowId !== "string" ||
    !/^[1-9][0-9]{0,9}$/.test(windowId) ||
    Number(windowId) > 0xffffffff ||
    !Array.isArray(bounds) ||
    bounds.length !== 4
  )
    return;
  const [x, y, width, height]: unknown[] = bounds;
  if (
    !bounded(x, -32768, 32768) ||
    !bounded(y, -32768, 32768) ||
    !bounded(width, 1, 16384) ||
    !bounded(height, 1, 16384)
  )
    return;
  return { pid, identity, windowId, bounds: [x, y, width, height] };
}

function localFrame(value: unknown): LocalFrame | undefined {
  const fields = object(value, ["width", "height", "inputs", "digest", "axDigest", "mime"]);
  if (!fields) return;
  const { width, height, inputs, digest, axDigest, mime } = fields;
  if (
    typeof digest !== "string" ||
    !hash.test(digest) ||
    typeof axDigest !== "string" ||
    !hash.test(axDigest) ||
    (mime !== "image/png" && mime !== "image/jpeg")
  )
    return;
  const parsed = computerFrameSchema.safeParse({ frameId: frameProbeId, width, height, inputs });
  if (parsed.success)
    return {
      width: parsed.data.width,
      height: parsed.data.height,
      inputs: parsed.data.inputs,
      digest,
      axDigest,
      mime,
    };
}

function parseResult(value: unknown) {
  const windowResult = object(value, ["kind", "window"]);
  if (windowResult?.kind === "window") {
    const window = localWindow(windowResult.window);
    if (window) return { kind: "window" as const, window };
  }
  const image = object(value, ["kind", "frame", "data"]);
  if (image?.kind === "image" && typeof image.data === "string") {
    const frame = localFrame(image.frame);
    if (frame) return { kind: "image" as const, frame, data: image.data };
  }
  if (object(value, ["kind"])?.kind === "dispatched") return { kind: "dispatched" as const };
  const status = object(value, [
    "kind",
    "accessibility",
    "screenRecording",
    "sessionLocked",
    "windowCapture",
  ]);
  if (status?.kind === "status") {
    const { accessibility, screenRecording, sessionLocked, windowCapture } = status;
    if (
      typeof windowCapture === "boolean" &&
      typeof accessibility === "boolean" &&
      typeof screenRecording === "boolean" &&
      (sessionLocked === null || typeof sessionLocked === "boolean")
    )
      return {
        kind: "status" as const,
        accessibility,
        screenRecording,
        sessionLocked,
        windowCapture,
      };
  }
  throw new Error(invalidResponse);
}

type Expected = Parameters<ComputerDriver>[1];
type Request =
  | { v: 1; op: "doctor" | "permissions" }
  | { v: 1; op: "perform"; action: ComputerAction; expected: Expected; access: ComputerAccess };

function supportedMac(): boolean {
  // macOS 14 从 Darwin 23 开始。
  return (
    process.platform === "darwin" &&
    process.arch === "arm64" &&
    Number(release().split(".")[0]) >= 23
  );
}

/** 供桌面设备入口检查图形用户。原生组件仍会对每步单独检查会话并显示确认框。 */
export async function computerDesktopAvailable(signal?: AbortSignal): Promise<boolean> {
  const uid = process.getuid?.();
  if (!supportedMac() || signal?.aborted || !uid || uid !== process.geteuid?.()) return false;
  try {
    if (statSync("/dev/console").uid !== uid) return false;
    const domain = await runProcess({
      command: "/bin/launchctl",
      args: ["managername"],
      cwd: "/",
      env: {},
      signal,
      timeoutMs: 1500,
      maxBytes: 1024,
    });
    return domain.trim() === "Aqua" && statSync("/dev/console").uid === uid && !signal?.aborted;
  } catch {
    // 图形用户可能在检查期间退出。
    return false;
  }
}

/** CLI 另外要求本机交互终端，禁止通过重定向或 SSH 启动。 */
export async function computerTerminalAvailable(signal?: AbortSignal): Promise<boolean> {
  return (
    Boolean(process.stdin.isTTY && process.stdout.isTTY) &&
    process.env.SSH_CONNECTION === undefined &&
    process.env.SSH_CLIENT === undefined &&
    process.env.SSH_TTY === undefined &&
    (await computerDesktopAvailable(signal))
  );
}

function countFields(value: unknown): number {
  if (Array.isArray(value))
    return value.reduce<number>((total, item: unknown) => total + countFields(item), 0);
  if (!value || typeof value !== "object") return 0;
  const fields = Object.values(value) as unknown[];
  return fields.reduce<number>((total, item) => total + countFields(item), fields.length);
}

async function exchange(
  executable: string,
  request: Request,
  signal?: AbortSignal,
  timeoutMs?: number,
) {
  if (!isAbsolute(executable) || signal?.aborted) throw new ComputerFailure("unavailable");
  const input = JSON.stringify(request) + "\n";
  if (Buffer.byteLength(input) - 1 > 32 * 1024) throw new ComputerFailure("limit");
  const chunks: Buffer[] = [];
  try {
    const child = startProcess(
      {
        command: executable,
        args: ["--stdio"],
        cwd: "/",
        env: {},
        timeoutMs:
          timeoutMs ??
          (request.op === "permissions"
            ? 30_000
            : request.op === "doctor"
              ? 8_000
              : COMPUTER_EXECUTE_MS),
        maxBytes:
          request.op === "perform" && request.action.step.kind === "screenshot"
            ? imageResponseLimit
            : 4096,
      },
      (chunk) => chunks.push(chunk),
    );
    const abort =
      signal && addAbortListener(signal, () => void child.stop(new Error(invalidResponse)));
    const timer = setTimeout(() => void child.stop(new Error(invalidResponse)), child.timeoutMs);
    try {
      if (!signal?.aborted) child.end(input);
      if (await child.done) throw new Error(invalidResponse);
      signal?.throwIfAborted();
    } finally {
      clearTimeout(timer);
      abort?.[Symbol.dispose]();
    }
    const line = new TextDecoder("utf-8", { fatal: true, ignoreBOM: true }).decode(
      Buffer.concat(chunks),
    );
    if (!line.endsWith("\n") || line.indexOf("\n") !== line.length - 1 || line.includes("\r"))
      throw new Error(invalidResponse);
    const value: unknown = JSON.parse(line);
    const response = object(value, ["v", "ok", "result"]);
    const error = object(value, ["v", "ok", "code"]);
    const result =
      response?.v === 1 && response.ok === true ? parseResult(response.result) : undefined;
    const code = error?.v === 1 && error.ok === false ? error.code : undefined;
    // JSON.parse 会覆盖重复字段，冒号计数须与验证过的对象字段数一致。
    let fields = 0;
    let quoted = false;
    for (let index = 0; index < line.length; index++) {
      const char = line[index];
      if (quoted && char === "\\") index++;
      else if (char === '"') quoted = !quoted;
      else if (!quoted && char === ":") fields++;
    }
    if (result && fields === 3 + countFields(result)) return result;
    // 原生程序回报 unknown 或与它失去联系时，都要让设备保留结果未知的状态。
    if (
      fields === 3 &&
      (code === "denied" ||
        code === "unavailable" ||
        code === "changed" ||
        code === "limit" ||
        code === "failed")
    )
      throw new ComputerFailure(code);
    throw new Error(invalidResponse);
  } catch (error) {
    if (error instanceof ComputerFailure) throw error;
    // oxlint-disable-next-line preserve-caught-error -- 解析和进程错误可能含本机响应内容。
    throw new Error(invalidResponse);
  }
}

async function diagnose(
  executable: string,
  op: "doctor" | "permissions",
  signal?: AbortSignal,
  available = computerTerminalAvailable,
): Promise<{ ok: boolean; lines: string[] }> {
  const cancelled = { ok: false, lines: ["电脑组件检查已取消。"] };
  if (signal?.aborted) return cancelled;
  if (!supportedMac())
    return { ok: false, lines: ["电脑组件需要 Apple silicon 和 macOS 14 或更新版本。"] };
  if (!(await available(signal)))
    return signal?.aborted
      ? cancelled
      : { ok: false, lines: ["请在已解锁的 Mac 本机前台交互终端运行。"] };
  try {
    const status = await exchange(executable, { v: 1, op }, signal);
    if (status.kind !== "status") throw new ComputerFailure("failed");
    const lines: string[] = [];
    if (!status.windowCapture)
      lines.push("当前系统只能核对窗口。截图、点击、滚动和输入需要 macOS 14.2 或更新版本。");
    if (status.sessionLocked !== false) lines.push("请登录并解锁本机图形会话。");
    if (!status.accessibility)
      lines.push("请在系统设置中检查 Minibot Computer Use 的辅助功能权限。");
    if (status.windowCapture && !status.screenRecording)
      lines.push("请在系统设置中检查 Minibot Computer Use 的屏幕录制权限。");
    return lines.length
      ? { ok: false, lines }
      : { ok: true, lines: ["本机图形会话、辅助功能和屏幕录制权限均通过检查。"] };
  } catch {
    // 诊断仅显示本地生成的文字。
    return signal?.aborted
      ? cancelled
      : { ok: false, lines: ["无法读取电脑组件状态。请检查本机组件安装后重试。"] };
  }
}

/** 只读取指定的已核验组件的状态，无需用户发起系统授权。 */
export function checkComputer(
  executable: string,
  signal?: AbortSignal,
): Promise<{ ok: boolean; lines: string[] }> {
  return diagnose(executable, "doctor", signal);
}

/** 仅供用户显式运行授权命令时调用，启动前核对本机前台交互会话。 */
export function requestComputerPermissions(
  executable: string,
  signal?: AbortSignal,
): Promise<{ ok: boolean; lines: string[] }> {
  return diagnose(executable, "permissions", signal);
}

/** 固定由桌面本地菜单调用。只有前台图形会话可检查权限或触发系统授权。 */
export function desktopComputerPermissions(
  executable: string,
  request: boolean,
  signal: AbortSignal,
): Promise<{ ok: boolean; lines: string[] }> {
  return diagnose(executable, request ? "permissions" : "doctor", signal, computerDesktopAvailable);
}

async function installationStamp(executable: string) {
  const info = await stat(executable, { bigint: true });
  if (!info.isFile()) throw new ComputerFailure("unavailable");
  return [info.dev, info.ino, info.size, info.mtimeNs, info.ctimeNs].join(":");
}

type DriverOptions = {
  enabled: (signal: AbortSignal) => Promise<string | undefined>;
  terminal?: typeof computerTerminalAvailable;
  timeoutMs?: number;
};

/** 在设备启动时固定安装。每步核对组件仍已启用，任何失败都不会重试。可注入终端检查供合成进程测试。 */
export async function createComputerDriver(
  executable: string,
  options: DriverOptions,
): Promise<ComputerDriver> {
  if (!isAbsolute(executable)) throw new ComputerFailure("unavailable");
  const stamp = await installationStamp(executable);
  const terminal = options.terminal ?? computerTerminalAvailable;
  return async (action, expected, signal, access) => {
    const checkedAction = computerActionSchema.safeParse(action);
    const window = expected.window === undefined ? undefined : localWindow(expected.window);
    const expectedFrame = expected.frame === undefined ? undefined : localFrame(expected.frame);
    const checkedAccess = computerAccessSchema.safeParse(access);
    if (
      !checkedAction.success ||
      (expected.window !== undefined && !window) ||
      (expected.frame !== undefined && !expectedFrame) ||
      !checkedAccess.success ||
      checkedAccess.data.memberId !== checkedAccess.data.ownerId
    )
      throw new ComputerFailure("denied");
    const { step } = checkedAction.data;
    if (
      (step.kind === "observe" && (window || expectedFrame)) ||
      (step.kind === "screenshot" && (!window || expectedFrame)) ||
      ((step.kind === "click" || step.kind === "scroll") &&
        (!window ||
          !expectedFrame ||
          step.x >= expectedFrame.width ||
          step.y >= expectedFrame.height)) ||
      (step.kind === "input" && (!window || !expectedFrame?.inputs.includes(step.elementId)))
    )
      throw new ComputerFailure("changed");

    try {
      signal.throwIfAborted();
      if (
        !(await terminal(signal)) ||
        (await options.enabled(signal)) !== executable ||
        (await installationStamp(executable)) !== stamp
      )
        throw new ComputerFailure("unavailable");
    } catch {
      // 安装可能已停用、移动或失效，不能继续派发。
      throw new ComputerFailure("unavailable");
    }
    const result = await exchange(
      executable,
      {
        v: 1,
        op: "perform",
        action: checkedAction.data,
        expected: { window, frame: expectedFrame },
        access: checkedAccess.data,
      },
      signal,
      options.timeoutMs,
    );
    if (step.kind === "observe" && result.kind === "window") return result;
    if (step.kind === "screenshot" && result.kind === "image") {
      const { data, frame } = result;
      if (data.length > encodedLimit) throw new ComputerFailure("limit");
      const bytes = Buffer.from(data, "base64");
      if (bytes.length > COMPUTER_IMAGE_MAX) throw new ComputerFailure("limit");
      const size = computerImageDimensions(frame.mime, bytes);
      if (
        bytes.toString("base64") !== data ||
        size?.width !== frame.width ||
        size.height !== frame.height ||
        createHash("sha256").update(bytes).digest("hex") !== frame.digest
      )
        throw new ComputerFailure("failed");
      return { kind: "image", frame, bytes };
    }
    if (step.kind !== "observe" && step.kind !== "screenshot" && result.kind === "dispatched")
      return result;
    throw new Error(invalidResponse);
  };
}
