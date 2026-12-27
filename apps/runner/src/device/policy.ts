/** 本机策略把协议动作限制在专用根目录。文件预检和执行交给同一系统执行器，根目录身份参与策略版本。 */
import { createHash } from "node:crypto";
import { realpathSync, statSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, isAbsolute, join, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";
import {
  DEVICE_FILE_MAX,
  browserSitesSchema,
  deviceCommand,
  validCommandOutput,
  devicePolicySchema,
  type DeviceAction,
  type DeviceCapability,
  type DeviceOutcome,
  type DevicePolicy,
} from "@minibot/protocol";
import {
  deviceBrowserExecutable,
  DeviceBrowserFailure,
  deviceBrowserRevision,
  type DeviceBrowserOptions,
} from "#capabilities/browser/index.ts";
import { componentConfiguration } from "#cli/component-state.ts";
import { dataDir } from "#machine/home.ts";
import { deviceGitProgram, runDeviceCommand, runWorker } from "./process.ts";

type ErrorCode = Extract<DeviceOutcome, { kind: "error" }>["code"];
type RootIdentity = [number, number, number, number, string][];
type FileAction = Exclude<DeviceAction, { action: "computer" | "browser" | "office" | "git" }>;

const knownErrors = new Set([
  "denied",
  "changed",
  "unavailable",
  "limit",
  "expired",
  "cancelled",
  "invalid",
  "failed",
]);
const reservedNames = /^\.minibot-device-/i;

/** 此类错误的提示由本机程序固定编写，可以输出到终端。 */
export class DeviceSetupError extends Error {}

function canonicalPotential(path: string): string {
  try {
    return realpathSync.native(path);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "ENOENT" || path === dirname(path)) throw error;
    return join(
      canonicalPotential(dirname(path)),
      path.slice(dirname(path).length + (dirname(path) === sep ? 0 : 1)),
    );
  }
}

function normalized(path: string): string {
  return path.normalize("NFC").toLowerCase();
}

function contains(parent: string, path: string): boolean {
  return parent === path || path.startsWith(parent.endsWith(sep) ? parent : parent + sep);
}

function overlap(first: string, second: string): boolean {
  const a = normalized(first);
  const b = normalized(second);
  return contains(a, b) || contains(b, a);
}

function protectedPaths(): string[] {
  const home = homedir();
  return [
    join(home, ".minibot"),
    join(home, ".minibot-desktop-components"),
    join(home, ".pi"),
    join(home, ".ssh"),
    join(home, ".config"),
    join(home, ".aws"),
    join(home, ".gnupg"),
    join(home, "Library"),
    process.env.MINIBOT_HOME,
    process.env.PI_CODING_AGENT_DIR,
    dirname(process.execPath),
    process.argv[1] && dirname(resolve(process.argv[1])),
    dirname(fileURLToPath(import.meta.url)),
    "/etc",
    "/bin",
    "/sbin",
    "/usr",
    "/System",
  ]
    .filter((path): path is string => Boolean(path))
    .map((path) => canonicalPotential(resolve(path)));
}

function absolute(path: string): string {
  if (!isAbsolute(path) || /[\p{Cc}\p{Cf}]/u.test(path))
    throw new DeviceSetupError("设备目录必须是有效的绝对路径。");
  return resolve(path);
}

function resultObject(value: unknown): Record<string, unknown> {
  if (typeof value !== "object" || value === null || Array.isArray(value))
    throw new DeviceFailure("failed");
  return value as Record<string, unknown>;
}

function getWorkerResult(value: unknown): Record<string, unknown> {
  const output = resultObject(value);
  if (typeof output.error === "string") {
    if (knownErrors.has(output.error)) throw new DeviceFailure(output.error as ErrorCode);
    throw new Error("设备本机执行结果无法确认。");
  }
  return output;
}

/** 用于把可确定的本机拒绝转换为协议错误。其余执行错误的副作用可能未知。 */
export class DeviceFailure extends Error {
  /** 错误码可发给 Server。 */
  readonly code: ErrorCode;

  /** 不保留任何操作参数或系统错误原文。 */
  constructor(code: ErrorCode) {
    super(code);
    this.code = code;
  }
}

/** 策略版本、收据等使用有固定字段顺序的摘要。 */
export function deviceDigest(value: unknown): string {
  return createHash("sha256").update(JSON.stringify(value)).digest("hex");
}

/** 声明的设备目录必须与运行文件、凭证和身份目录独立。 */
export function devicePaths(
  root: string,
  state: string,
  revoking = false,
): { root: string; home: string } {
  const requestedRoot = absolute(root);
  const home = canonicalPotential(absolute(state));
  const canonicalRoot = revoking
    ? canonicalPotential(requestedRoot)
    : realpathSync.native(requestedRoot);
  if (canonicalRoot !== requestedRoot || home !== absolute(state)) {
    throw new DeviceSetupError("设备根目录和身份目录必须使用真实路径。");
  }
  if (
    overlap(canonicalRoot, home) ||
    [".minibot-device", ".minibot-desktop-devices"].some((name) =>
      overlap(canonicalPotential(join(homedir(), name)), canonicalRoot),
    ) ||
    protectedPaths().some((path) => overlap(path, canonicalRoot) || overlap(path, home))
  ) {
    throw new DeviceSetupError("设备根目录或身份目录与凭证、数据或程序目录重叠。");
  }
  return { root: canonicalRoot, home };
}

/** 检查身份目录的所有者和上级路径，提供平台支持时也检查 ACL。 */
export async function checkDeviceStatePath(path: string): Promise<void> {
  if (process.platform === "darwin") {
    const result = getWorkerResult(
      await runWorker({ phase: "inspect", root: path }, AbortSignal.timeout(10_000)),
    );
    if (!Array.isArray(result.rootIdentity)) throw new DeviceSetupError("设备身份目录不可用。");
    return;
  }
  const stat = statSync(path);
  if (
    !stat.isDirectory() ||
    stat.uid !== process.getuid?.() ||
    (stat.mode & 0o077) !== 0 ||
    realpathSync.native(path) !== path
  ) {
    throw new DeviceSetupError("设备身份目录必须由当前用户独占。");
  }
  for (let parent = dirname(path); parent !== path; parent = dirname(path)) {
    const ancestor = statSync(parent);
    if (
      (ancestor.uid !== 0 && ancestor.uid !== process.getuid?.()) ||
      ((ancestor.mode & 0o022) !== 0 && (ancestor.mode & 0o1000) === 0)
    ) {
      throw new DeviceSetupError("设备身份目录的上级路径不安全。");
    }
    path = parent;
  }
}

/** 文件执行只在通过实际系统检查的平台启用。 */
export async function createDevicePolicy(
  root: string,
  configured: DeviceCapability[],
  deviceId: string,
  configuredApps?: string[],
  configuredSites?: string[],
  home?: string,
  disabledComponents: readonly ("computer" | "browser" | "office")[] = [],
): Promise<LocalPolicy> {
  const disabled = new Set<DeviceCapability>(disabledComponents);
  const capabilities = configured.filter((capability) => !disabled.has(capability));
  const computerApps = disabled.has("computer") ? undefined : configuredApps;
  const originalSites = configuredSites && browserSitesSchema.parse(configuredSites).toSorted();
  const sites = disabled.has("browser") ? undefined : originalSites;
  if (configured.length && (process.platform !== "darwin" || !process.getuid?.())) {
    throw new DeviceSetupError(
      "当前平台或用户不支持设备执行。请使用非 root 用户在支持的 macOS 上启动。",
    );
  }
  const inspected = configured.length
    ? getWorkerResult(await runWorker({ phase: "inspect", root }, AbortSignal.timeout(10_000)))
    : { rootIdentity: [] };
  if (!Array.isArray(inspected.rootIdentity)) throw new DeviceSetupError("设备根目录不可用。");
  const rootIdentity = inspected.rootIdentity as RootIdentity;
  if (capabilities.includes("command")) await runDeviceCommand(root, AbortSignal.timeout(10_000));
  if (capabilities.includes("git") && !deviceGitProgram())
    throw new DeviceSetupError("请先安装 Xcode 命令行工具或 Xcode，并检查本机 Git。");
  const needsBrowser = capabilities.includes("browser");
  const needsOffice = capabilities.includes("office");
  const config =
    needsBrowser || needsOffice
      ? (
          await componentConfiguration(dataDir, {
            ...process.env,
            MINIBOT_BROWSER_ORIGINS: sites?.join(","),
            MINIBOT_BROWSER_ACTIONS: "0",
          })
        ).environment
      : undefined;
  const officePython = needsOffice ? config?.MINIBOT_OFFICE_PYTHON : undefined;
  if (needsOffice && !officePython)
    throw new DeviceSetupError("请先安装并启用 office 组件，并检查本机隔离支持。");
  let browser: LocalPolicy["browser"];
  if (needsBrowser) {
    const python = config?.MINIBOT_BROWSER_PYTHON;
    const browserExecutable = config?.MINIBOT_BROWSER_EXECUTABLE;
    if (!home || !sites || !python || !browserExecutable)
      throw new DeviceSetupError(
        "请先启用 browser 组件，设置 MINIBOT_BROWSER_EXECUTABLE 并指定允许的网站。",
      );
    try {
      await deviceBrowserExecutable(browserExecutable);
    } catch (error) {
      throw new DeviceSetupError(
        error instanceof DeviceBrowserFailure
          ? error.message
          : "设备浏览器路径不可用，请检查 MINIBOT_BROWSER_EXECUTABLE。",
      );
    }
    const revisions = new Map<string, string>();
    for (const site of sites) {
      revisions.set(site, await deviceBrowserRevision({ home, deviceId, site }));
    }
    browser = { home, deviceId, python, browserExecutable, revisions };
  }
  const configurationVersion = deviceDigest([
    2,
    deviceId,
    root,
    rootIdentity,
    configured,
    ...(configuredApps ? [configuredApps] : []),
    ...(originalSites ? [originalSites] : []),
  ]);
  const availableVersion =
    capabilities.length === configured.length
      ? configurationVersion
      : deviceDigest([configurationVersion, capabilities]);
  const policy = devicePolicySchema.parse({
    // 本机手动更换登录时保留设备身份，Server 必须作废此前基于旧账号的审批和持续授权。
    version: browser ? deviceDigest([availableVersion, [...browser.revisions]]) : availableVersion,
    root,
    capabilities,
    ...(computerApps && { computerApps }),
    ...(sites && { browserSites: sites }),
  });
  return {
    policy,
    rootIdentity,
    ...(officePython && { officePython }),
    ...(browser && { browser }),
    configurationVersion,
  };
}

/** 由启动时实际探测得到，只由设备进程构造。 */
export type LocalPolicy = {
  policy: DevicePolicy;
  rootIdentity: RootIdentity;
  officePython?: string | undefined;
  configurationVersion?: string;
  browser?: Omit<DeviceBrowserOptions, "site" | "expectedRevision"> & {
    revisions: ReadonlyMap<string, string>;
  };
};

function actionTarget(operation: FileAction): string | undefined {
  if (operation.action === "disk") return undefined;
  if (operation.action === "command") {
    if (!deviceCommand(operation)) throw new DeviceFailure("denied");
    return operation.cwd;
  }
  return operation.path;
}

function workerInput(local: LocalPolicy, operation: FileAction) {
  if (!local.policy.capabilities.includes(operation.action)) throw new DeviceFailure("denied");
  const relative = actionTarget(operation);
  if (relative?.split("/").some((part) => reservedNames.test(part)))
    throw new DeviceFailure("denied");
  return {
    action: operation.action,
    ...(operation.action === "command" && { argv: deviceCommand(operation) }),
    root: local.policy.root,
    rootIdentity: local.rootIdentity,
    relative,
    limit: DEVICE_FILE_MAX,
  };
}

/** 只读取文件系统元数据。预检返回的指纹绑定目录、目标和文件状态。 */
export async function prepareDeviceOperation(
  local: LocalPolicy,
  operation: FileAction,
  signal: AbortSignal,
) {
  const reply = getWorkerResult(
    await runWorker({ ...workerInput(local, operation), phase: "prepare" }, signal),
  );
  if (
    typeof reply.target !== "string" ||
    reply.target.length > 2048 ||
    typeof reply.fingerprint !== "string"
  )
    throw new DeviceFailure("failed");
  return { target: reply.target, fingerprint: reply.fingerprint };
}

/** 复核指纹后执行，文件字节仅通过单独的上传函数传出。 */
export async function executeDeviceOperation(
  local: LocalPolicy,
  operation: FileAction,
  fingerprint: string,
  deadline: number,
  signal: AbortSignal,
  upload: (data: Buffer) => Promise<void>,
): Promise<DeviceOutcome> {
  const content =
    operation.action === "create" || operation.action === "update" ? operation.text : undefined;
  const reply = getWorkerResult(
    await runWorker(
      { ...workerInput(local, operation), phase: "execute", fingerprint, deadline, text: content },
      signal,
    ),
  );
  signal.throwIfAborted();
  switch (operation.action) {
    case "read": {
      if (typeof reply.data !== "string") throw new DeviceFailure("failed");
      const data = Buffer.from(reply.data, "base64");
      if (data.length > DEVICE_FILE_MAX) throw new DeviceFailure("limit");
      await upload(data);
      return { kind: "file", size: data.length };
    }
    case "disk": {
      const { available, total } = reply;
      if (
        typeof available !== "number" ||
        typeof total !== "number" ||
        !Number.isSafeInteger(total) ||
        !Number.isSafeInteger(available) ||
        available < 0 ||
        total < available
      ) {
        throw new DeviceFailure("failed");
      }
      return { kind: "disk", available, total };
    }
    case "command": {
      if (typeof reply.stdout !== "string" || reply.stdout.length > 4096)
        throw new DeviceFailure("failed");
      let text = reply.stdout.trim();
      if (deviceCommand(operation)?.[0] === "/bin/df") {
        // 文件系统名称和挂载点属于本机，只提取这一卷的三个容量与百分比。
        const lines = text.split("\n");
        if (lines.length !== 2) throw new DeviceFailure("failed");
        const fields = lines[1]!.trim().split(/\s+/);
        text = `总计 ${fields[1]}，已用 ${fields[2]}，可用 ${fields[3]}，使用率 ${fields[4]}`;
      }
      if (!validCommandOutput(operation, text)) throw new DeviceFailure("failed");
      return { kind: "command", text };
    }
    default:
      return { kind: "ok" };
  }
}
