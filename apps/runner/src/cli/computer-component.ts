/** 安装及核验 macOS 原生电脑组件。发布清单由 CLI 提供，托管目录只记录安装和启用状态。 */
import { createHash } from "node:crypto";
import { constants } from "node:fs";
import {
  access,
  lstat,
  mkdir,
  open,
  readdir,
  rename,
  rm,
  unlink,
  writeFile,
} from "node:fs/promises";
import { homedir, release as kernelRelease } from "node:os";
import { join } from "node:path";
import { runProcess } from "#runtime/process.ts";
import {
  componentDirectory,
  ComponentError,
  componentInstallations,
  discardComponent,
  installationInProgress,
  publishComponent,
  reserveComponent,
} from "./component-store.ts";
import { computerRelease, type ComputerRelease } from "./computer-release.ts";

const appName = "Minibot Computer Use.app";
const maxBytes = 64 * 1024 * 1024;
const unsupported = "computer 需要 macOS 14 或更新版本、arm64 和普通用户账号。";
const missingManifest = "当前 CLI 缺少有效的 computer 发布清单。请安装包含该清单的 CLI。";
const invalidApp = "computer 的应用结构、文件权限或签名校验失败。";
const notEnabled = "请先安装并启用 computer 组件。";

function supported() {
  const uid = process.getuid?.();
  return (
    process.platform === "darwin" &&
    process.arch === "arm64" &&
    Number(kernelRelease().split(".")[0]) >= 23 &&
    !!uid &&
    uid === process.geteuid?.()
  );
}

async function localTool(
  command: string,
  args: string[],
  signal?: AbortSignal,
  timeoutMs = 10_000,
) {
  return runProcess({
    command,
    args,
    cwd: "/",
    env: { HOME: homedir(), PATH: "/usr/bin:/bin", LANG: "C" },
    timeoutMs,
    maxBytes: 64 * 1024,
    signal,
  });
}

async function readBounded(path: string, signal?: AbortSignal): Promise<Buffer> {
  signal?.throwIfAborted();
  const file = await open(path, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
  try {
    const info = await file.stat();
    if (!info.isFile() || info.size > maxBytes) throw new Error();
    const bytes = Buffer.alloc(info.size + 1);
    let offset = 0;
    while (offset < bytes.length) {
      signal?.throwIfAborted();
      const { bytesRead } = await file.read(bytes, offset, bytes.length - offset, null);
      if (!bytesRead) break;
      offset += bytesRead;
    }
    if (offset !== info.size) throw new Error();
    return bytes.subarray(0, offset);
  } finally {
    await file.close();
  }
}

async function download(
  { repository, version }: ComputerRelease,
  signal: AbortSignal,
): Promise<Buffer> {
  const deadline = AbortSignal.any([signal, AbortSignal.timeout(60_000)]);
  let url = new URL(
    `https://github.com/${repository}/releases/download/v${version}/minibot-computer-use-darwin-arm64.zip`,
  );
  for (let redirects = 0; redirects <= 3; redirects++) {
    const response = await fetch(url, { redirect: "manual", signal: deadline });
    if (response.status === 200 && response.body) {
      const reader = response.body.getReader();
      const chunks: Uint8Array[] = [];
      let bytes = 0;
      try {
        if (Number(response.headers.get("content-length")) > maxBytes) throw new Error();
        for (;;) {
          const chunk = await reader.read();
          if (chunk.done) return Buffer.concat(chunks, bytes);
          bytes += chunk.value.byteLength;
          if (bytes > maxBytes) throw new Error();
          chunks.push(chunk.value);
        }
      } finally {
        await reader.cancel().catch(() => {
          // 下载超时或取消时，响应流可能已经关闭。
        });
      }
    }
    await response.body?.cancel();
    const location = response.headers.get("location");
    if (!location || ![301, 302, 303, 307, 308].includes(response.status)) break;
    url = new URL(location, url);
    if (
      url.protocol !== "https:" ||
      url.port ||
      url.username ||
      url.password ||
      !["release-assets.githubusercontent.com", "objects.githubusercontent.com"].includes(
        url.hostname,
      )
    )
      break;
  }
  throw new Error();
}

function digest(bytes: Buffer): string {
  return createHash("sha256").update(bytes).digest("hex");
}

async function checkTree(path: string, signal?: AbortSignal): Promise<boolean> {
  signal?.throwIfAborted();
  const info = await lstat(path);
  if (info.uid !== process.getuid?.() || (info.mode & 0o7022) !== 0) return false;
  if (!info.isDirectory()) return info.isFile() && info.nlink === 1;
  for (const entry of await readdir(path)) {
    if (!(await checkTree(join(path, entry), signal))) return false;
  }
  return true;
}

async function verifiedExecutable(
  directory: string,
  release: ComputerRelease,
  signal?: AbortSignal,
  install = false,
): Promise<string> {
  const app = join(directory, appName);
  if (!(await checkTree(app, signal))) throw new Error();
  // POSIX 权限位不覆盖 macOS ACL，额外的 ACL 授权会使安装失去独占写入保障。
  for (const flags of ["-ledn", "-leRn"]) {
    const permissions = await localTool("/bin/ls", [flags, app], signal);
    if (/^\s*\d+: /m.test(permissions)) throw new Error();
  }
  const executable = join(app, "Contents", "MacOS", "minibot-computer-use");
  await access(executable, constants.X_OK);
  const bytes = await readBounded(executable, signal);
  if (
    bytes.length < 32 ||
    bytes.readUInt32LE(0) !== 0xfeedfacf ||
    bytes.readUInt32LE(4) !== 0x0100000c ||
    bytes.readUInt32LE(12) !== 2 ||
    digest(bytes) !== release.executableSha256
  )
    throw new Error();
  const id = release.teamId ? "com.minibot.computer-use" : "com.minibot.computer-use.dev";
  const plist = join(app, "Contents", "Info.plist");
  for (const [key, expected] of [
    ["CFBundleIdentifier", id],
    ["CFBundleShortVersionString", release.version.split("-")[0]],
    ["CFBundleVersion", release.version.split("-")[0]],
    ["MinibotVersion", release.version],
    ["CFBundleExecutable", "minibot-computer-use"],
  ] as const) {
    const value = await localTool(
      "/usr/bin/plutil",
      ["-extract", key, "raw", "-o", "-", plist],
      signal,
    );
    if (value.trimEnd() !== expected) throw new Error();
  }
  const requirement = release.teamId
    ? `identifier "${id}" and anchor apple generic and certificate 1[field.1.2.840.113635.100.6.2.6] exists and certificate leaf[field.1.2.840.113635.100.6.1.13] exists and certificate leaf[subject.OU] = "${release.teamId}"`
    : `identifier "${id}"`;
  // 公证在安装时核验。后续校验清单固定的 Mach-O（含签名）及其封存资源，无须重新查询公证。
  await localTool(
    "/usr/bin/codesign",
    [
      "--verify",
      "--strict",
      "--deep",
      `-R=${install && release.teamId ? `${requirement} and notarized` : requirement}`,
      app,
    ],
    signal,
    install ? 60_000 : 10_000,
  );
  signal?.throwIfAborted();
  return executable;
}

async function inventory(dataDir: string, create = false) {
  const directory = await componentDirectory(dataDir, create);
  if (!directory) return;
  const { installations, damaged } = await componentInstallations(directory, "computer");
  return { directory, installations, damaged };
}

/** 仅普通用户可安装。通过清单校验的归档才交给解压工具，失败或取消时撤销本次安装。 */
export async function installComputer(
  dataDir: string,
  archive: string | undefined,
  signal: AbortSignal,
  loadRelease = computerRelease,
): Promise<void> {
  signal.throwIfAborted();
  if (!supported()) throw new ComponentError(unsupported);
  const release = await loadRelease();
  if (!release) throw new ComponentError(missingManifest);
  signal.throwIfAborted();
  if (!archive && !release.teamId)
    throw new ComponentError("本地开发版 computer 只允许通过 --archive 安装。");
  const store = await inventory(dataDir, true);
  if (!store || store.damaged)
    throw new ComponentError("computer 安装记录不安全。请检查托管组件目录。");
  if (store.installations.some((item) => item.readyAt !== undefined))
    throw new ComponentError("computer 已安装。如需重装，请先移除。");
  if (store.installations.some(installationInProgress))
    throw new ComponentError("computer 正在安装，请稍后重试。");

  const installation = await reserveComponent(store.directory, "computer", undefined);
  try {
    const current = await componentInstallations(store.directory, "computer");
    if (
      current.damaged ||
      current.installations.some(
        (item) =>
          item.path !== installation.path &&
          (item.readyAt !== undefined || installationInProgress(item)),
      )
    )
      throw new ComponentError("computer 存在其他托管安装，请稍后重试。");

    let bytes: Buffer;
    try {
      bytes = archive ? await readBounded(archive, signal) : await download(release, signal);
    } catch {
      throw new ComponentError(
        archive ? "无法读取 computer 安装归档。" : "无法下载 computer 发布归档，请核对网络连接。",
      );
    }
    signal.throwIfAborted();
    if (digest(bytes) !== release.sha256)
      throw new ComponentError("computer 安装归档的 SHA256 与 CLI 发布清单不一致。");

    const zip = join(installation.path, "archive.zip");
    await writeFile(zip, bytes, { flag: "wx", mode: 0o600, signal });
    try {
      const quarantine = archive
        ? await localTool("/usr/bin/xattr", ["-px", "com.apple.quarantine", archive], signal).catch(
            () => {
              // 本地归档可能没有隔离属性。正式发布包仍附上隔离属性。
              return "";
            },
          )
        : "";
      if (quarantine.trim()) {
        await localTool("/usr/bin/xattr", ["-wx", "com.apple.quarantine", quarantine, zip], signal);
      } else if (release.teamId) {
        const date = Math.floor(Date.now() / 1000).toString(16);
        await localTool(
          "/usr/bin/xattr",
          ["-w", "com.apple.quarantine", `0083;${date};Minibot;`, zip],
          signal,
        );
      }
      const staging = join(installation.path, ".extract");
      await mkdir(staging, { mode: 0o700 });
      await localTool("/usr/bin/ditto", ["-x", "-k", "--qtn", zip, staging], signal, 60_000);
      const entries = await readdir(staging);
      if (entries.length !== 1 || entries[0] !== appName) throw new Error();
      await verifiedExecutable(staging, release, signal, true);
      await rename(join(staging, appName), join(installation.path, appName));
      await rm(staging, { recursive: true });
      await unlink(zip);
    } catch {
      throw new ComponentError(invalidApp);
    }
    signal.throwIfAborted();
    await publishComponent(installation);
  } catch (error) {
    await discardComponent(store.directory, installation);
    throw error;
  }
}

async function computerState(dataDir: string, signal?: AbortSignal) {
  if (!supported()) return { message: unsupported };
  try {
    const store = await inventory(dataDir);
    signal?.throwIfAborted();
    if (store?.damaged) return { message: "computer 的托管安装记录损坏或不安全。" };
    const ready = store?.installations.filter((item) => item.readyAt !== undefined) ?? [];
    const installation = ready.find((item) => item.enabled) ?? ready[0];
    if (!installation)
      return { message: store?.installations.length ? "computer 安装未完成。" : notEnabled };
    const release = await computerRelease();
    if (!release) return { message: missingManifest };
    const executable = await verifiedExecutable(installation.path, release, signal);
    const latest = await inventory(dataDir);
    if (latest?.damaged) return { message: "computer 的托管安装记录损坏或不安全。" };
    const current = latest?.installations.find(
      (item) =>
        item.path === installation.path &&
        item.info.dev === installation.info.dev &&
        item.info.ino === installation.info.ino,
    );
    if (!current || current.readyAt === undefined) return { message: notEnabled };
    return {
      installation: current,
      executable,
      message: current.enabled ? "托管组件已启用。" : "托管组件已安装，待 enable。",
    };
  } catch {
    // 校验失败与安装目录变化都关闭能力，诊断不包含文件系统或子进程的原始错误。
    return { message: invalidApp };
  }
}

/** 每次使用前重查安装记录、应用权限、签名及可执行文件。取消或校验失败时返回 undefined。 */
export async function enabledComputer(
  dataDir: string,
  signal?: AbortSignal,
): Promise<string | undefined> {
  const state = await computerState(dataDir, signal);
  return !signal?.aborted && state.installation?.enabled ? state.executable : undefined;
}

/** 只报告托管组件状态，不运行组件或请求权限。 */
export async function computerStatus(dataDir: string): Promise<string> {
  return (await computerState(dataDir)).message;
}

/** 启用前验证完整安装，并把已核验的安装记录交给标记写入方。 */
export async function computerToEnable(dataDir: string) {
  const state = await computerState(dataDir);
  if (!state.installation) throw new ComponentError(state.message);
  return state.installation;
}

/** 诊断和授权都要求已启用的可信版本，并复用相同的本机验证。 */
export async function computerForDiagnostics(dataDir: string, signal: AbortSignal) {
  const state = await computerState(dataDir, signal);
  if (!state.installation?.enabled || !state.executable)
    return { message: state.installation ? notEnabled : state.message };
  return { executable: state.executable };
}
