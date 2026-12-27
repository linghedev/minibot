/** 托管组件各自在独占目录安装，安装完成与启用分别用独占文件记录。只清理带有效安装记录的目录。 */
import { randomUUID } from "node:crypto";
import { constants, type Stats } from "node:fs";
import {
  access,
  lstat,
  mkdir,
  mkdtemp,
  open,
  readdir,
  realpath,
  rename,
  rm,
  stat,
  unlink,
} from "node:fs/promises";
import { basename, dirname, isAbsolute, join, resolve } from "node:path";

/** 仅这些组件的安装目录由 runner 管理。 */
export const componentNames = ["office", "office-render", "browser", "computer"] as const;

/** 安装记录和目录路径只接受这一组名称。 */
export type ComponentName = (typeof componentNames)[number];

type Directory = { path: string; info: Stats };

/** 每次安装的目录独立，已取得的引擎路径不会在重装时指向另一次安装。 */
export type ComponentInstallation = Directory & {
  pid: number;
  node: string | undefined;
  readyAt: number | undefined;
  enabled: boolean;
};

const unsafe = "托管组件目录或状态不安全。请检查 MINIBOT_HOME/components。";
const suffix = /^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/;

function validInstallationName(file: string, name: ComponentName): boolean {
  const prefix = `${name}-`;
  return file.startsWith(prefix) && suffix.test(file.slice(prefix.length));
}

/** 消息只由组件命令产生，可直接打印给部署者。 */
export class ComponentError extends Error {}

/** 只接受有明确位置的路径，保留虚拟环境入口的原始路径。 */
export function absoluteEnginePath(value: string | undefined): value is string {
  return value !== undefined && isAbsolute(value) && !/[\p{Cc}\p{Cf}]/u.test(value);
}

/** 部署者显式指定的引擎可以是符号链接，但目标必须是当前用户可用的普通文件。 */
export async function engineFile(
  path: string | undefined,
  mode: number,
): Promise<string | undefined> {
  if (!absoluteEnginePath(path)) return;
  try {
    const info = await stat(path);
    if (!info.isFile() || (info.mode & 0o022) !== 0) return;
    await access(path, mode);
    return path;
  } catch {
    // 组件在工作环境所在的机器上可能不存在，或者服务用户无权访问。
    return undefined;
  }
}

/** 显式设置无效时不回退。Bun 的可执行文件不能作为运行 Office 渲染器的 Node。 */
export async function componentNode(explicit?: string): Promise<string | undefined> {
  if (explicit !== undefined) return engineFile(explicit, constants.X_OK);
  for (const path of [
    !process.versions.bun && basename(process.execPath) === "node" ? process.execPath : undefined,
    "/opt/homebrew/bin/node",
    "/usr/local/bin/node",
    "/usr/bin/node",
  ]) {
    const node = await engineFile(path, constants.X_OK);
    if (node) return node;
  }
}

function missing(error: unknown): boolean {
  return (error as NodeJS.ErrnoException).code === "ENOENT";
}

async function entry(path: string): Promise<Stats | undefined> {
  try {
    return await lstat(path);
  } catch (error) {
    if (missing(error)) return;
    throw error;
  }
}

function ownedDirectory(info: Stats, forbidden = 0o077): boolean {
  return info.isDirectory() && info.uid === process.getuid?.() && (info.mode & forbidden) === 0;
}

async function sameDirectory({ path, info }: Directory, forbidden?: number): Promise<void> {
  const current = await lstat(path);
  if (!ownedDirectory(current, forbidden) || current.dev !== info.dev || current.ino !== info.ino)
    throw new ComponentError(unsafe);
}

/** 只在手动安装时创建目录。容许系统的父路径别名，拒绝数据目录和 components 本身的链接。 */
export async function componentDirectory(
  dataDir: string,
  create = false,
): Promise<Directory | undefined> {
  if (!dataDir.trim() || !absoluteEnginePath(resolve(dataDir))) throw new ComponentError(unsafe);
  const home = resolve(dataDir);
  if (create) await mkdir(home, { recursive: true, mode: 0o700 });
  const homeInfo = await entry(home);
  if (!homeInfo) return;
  if (!ownedDirectory(homeInfo, 0o022)) throw new ComponentError(unsafe);
  const canonicalHome = await realpath(home);
  await sameDirectory({ path: canonicalHome, info: homeInfo }, 0o022);
  const path = join(canonicalHome, "components");
  if (create) await mkdir(path, { recursive: true, mode: 0o700 });
  const info = await entry(path);
  if (!info) return;
  if (!ownedDirectory(info)) throw new ComponentError(unsafe);
  return { path, info };
}

function privateFile(info: Stats): boolean {
  return (
    info.isFile() &&
    info.uid === process.getuid?.() &&
    info.nlink === 1 &&
    (info.mode & 0o077) === 0
  );
}

async function marker(path: string): Promise<Stats | undefined> {
  const info = await entry(path);
  if (info && (!privateFile(info) || info.size !== 0)) throw new Error(unsafe);
  return info;
}

async function readInstallation(path: string, name: ComponentName): Promise<ComponentInstallation> {
  const info = await lstat(path);
  if (!ownedDirectory(info)) throw new Error(unsafe);
  const file = await open(
    join(path, "install.json"),
    constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK,
  );
  let record: unknown;
  try {
    const metadata = await file.stat();
    if (!privateFile(metadata) || metadata.size > 8192) throw new Error(unsafe);
    record = JSON.parse(await file.readFile("utf8")) as unknown;
  } finally {
    await file.close();
  }
  if (!record || typeof record !== "object") throw new Error(unsafe);
  const { format, id, pid, node } = record as Record<string, unknown>;
  if (
    format !== 1 ||
    id !== basename(path) ||
    typeof pid !== "number" ||
    !Number.isInteger(pid) ||
    pid < 1 ||
    pid > 0x7fff_ffff ||
    (name === "office-render"
      ? typeof node !== "string" || !absoluteEnginePath(node)
      : node !== undefined)
  )
    throw new Error(unsafe);

  const [ready, enabled] = await Promise.all([
    marker(join(path, "ready")),
    marker(join(path, "enabled")),
  ]);
  if (enabled && !ready) throw new Error(unsafe);
  return {
    path,
    info,
    pid,
    node: typeof node === "string" ? node : undefined,
    readyAt: ready?.mtimeMs,
    enabled: enabled !== undefined,
  };
}

/** 忽略其他软件的目录，单个损坏的组件记录不影响其他组件。安装完成时间较早的目录排在前面。 */
export async function componentInstallations(directory: Directory, name: ComponentName) {
  await sameDirectory(directory);
  const paths = (await readdir(directory.path)).filter((file) => validInstallationName(file, name));
  const installations: ComponentInstallation[] = [];
  let damaged = false;
  for (const file of paths) {
    try {
      installations.push(await readInstallation(join(directory.path, file), name));
    } catch (error) {
      if (!missing(error) || (await entry(join(directory.path, file)))) damaged = true;
    }
  }
  installations.sort(
    (a, b) =>
      (a.readyAt ?? Number.MAX_VALUE) - (b.readyAt ?? Number.MAX_VALUE) ||
      a.path.localeCompare(b.path),
  );
  return { installations, damaged };
}

/** 先保留最终路径再安装，避免移动虚拟环境后其中的绝对路径失效。 */
export async function reserveComponent(
  directory: Directory,
  name: ComponentName,
  node: string | undefined,
): Promise<ComponentInstallation> {
  if (!componentNames.includes(name)) throw new ComponentError("组件名称不受支持。");
  await sameDirectory(directory);
  const id = `${name}-${randomUUID()}`;
  const path = join(directory.path, id);
  await mkdir(path, { mode: 0o700 });
  const info = await lstat(path);
  const installation = { path, info, pid: process.pid, node, readyAt: undefined, enabled: false };
  try {
    const file = await open(join(path, "install.json"), "wx", 0o600);
    try {
      await file.writeFile(JSON.stringify({ format: 1, id, pid: process.pid, node }));
      await file.sync();
    } finally {
      await file.close();
    }
    return installation;
  } catch (error) {
    await discardComponent(directory, installation);
    throw error;
  }
}

async function setMarker(path: string): Promise<void> {
  try {
    const file = await open(path, "wx", 0o600);
    await file.close();
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "EEXIST" || !(await marker(path))) throw error;
  }
}

/** 安装子进程退出且引擎入口通过检查后，才发布安装完成的标记。 */
export async function publishComponent(installation: ComponentInstallation): Promise<void> {
  await sameDirectory(installation);
  await setMarker(join(installation.path, "ready"));
}

/** 空文件的创建和删除是原子的，重复执行时保持请求的启用状态。 */
export async function setComponentEnabled(
  installation: ComponentInstallation,
  enabled: boolean,
): Promise<void> {
  await sameDirectory(installation);
  if (!(await marker(join(installation.path, "ready")))) throw new Error("组件尚未安装完成。");
  const path = join(installation.path, "enabled");
  if (enabled) await setMarker(path);
  else if (await marker(path)) {
    await unlink(path).catch((error: unknown) => {
      if (!missing(error)) throw error;
    });
  }
}

/** 先从可见的安装目录中移出，再清理文件。递归删除只会移除其中的链接本身。 */
export async function discardComponent(
  directory: Directory,
  installation: ComponentInstallation,
): Promise<void> {
  if (
    dirname(installation.path) !== directory.path ||
    !componentNames.some((name) => validInstallationName(basename(installation.path), name))
  )
    throw new ComponentError(unsafe);
  await sameDirectory(directory);
  const trash = await mkdtemp(join(directory.path, ".removed-"));
  try {
    await sameDirectory(installation);
    await rename(installation.path, join(trash, "installation"));
  } catch (error) {
    if (!missing(error)) throw error;
  } finally {
    await rm(trash, { recursive: true, force: true });
  }
}

/** 仅手动清理时判断未完成的安装是否仍由安装进程使用。 */
export function installationInProgress(installation: ComponentInstallation): boolean {
  if (installation.readyAt !== undefined) return false;
  try {
    process.kill(installation.pid, 0);
    return true;
  } catch (error) {
    return (error as NodeJS.ErrnoException).code !== "ESRCH";
  }
}

async function managedFile(path: string, mode: number): Promise<string | undefined> {
  try {
    const info = await lstat(path);
    if (
      !info.isFile() ||
      info.uid !== process.getuid?.() ||
      info.nlink !== 1 ||
      (await realpath(path)) !== path
    )
      return;
    return await engineFile(path, mode);
  } catch {
    // 缺少安装产物或路径已变化时，让调用方停用该引擎。
    return undefined;
  }
}

/** 托管引擎入口必须以普通文件保存在原安装目录内。Python 还需要同目录下的虚拟环境配置。 */
export async function managedEngine(
  path: string,
  name: ComponentName,
): Promise<string | undefined> {
  if (name === "office-render")
    return managedFile(
      join(path, "node_modules", "@deepseek-ai", "libreoffice-kit", "lib", "cli.js"),
      constants.R_OK,
    );
  if (name === "computer") return;
  const venv = join(path, "venv");
  if (!(await managedFile(join(venv, "pyvenv.cfg"), constants.R_OK))) return;
  return managedFile(join(venv, "bin", "python"), constants.X_OK);
}
