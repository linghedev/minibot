/** 设备浏览器的专用配置。磁盘锁覆盖运行、保存和清除，也协调独立启动的本机登录与设备 Runner。 */
import { createHash, randomUUID } from "node:crypto";
import { constants } from "node:fs";
import { cp, lstat, mkdir, open, readdir, realpath, rename, rm } from "node:fs/promises";
import { basename, dirname, isAbsolute, join, resolve } from "node:path";
import { startProcess } from "#runtime/process.ts";

const revisionPattern = /^(guest|profile)-[a-f\d]{8}(?:-[a-f\d]{4}){3}-[a-f\d]{12}$/u;
const profilePattern = /^profile-[a-f\d]{8}(?:-[a-f\d]{4}){3}-[a-f\d]{12}$/u;

/** 只有本机写死的错误可以直接提示用户。网页、浏览器和系统的异常一律由调用方另行处理。 */
export class DeviceBrowserFailure extends Error {
  readonly code: "limit" | "changed" | "denied" | "unavailable" | "cancelled";
  constructor(code: DeviceBrowserFailure["code"], message: string) {
    super(message);
    this.code = code;
  }
}

/** 配置的本机范围。站点值应在调用前规范化和验证。 */
export type DeviceProfileScope = { home: string; deviceId: string; site: string };

function missing(error: unknown): boolean {
  return (error as NodeJS.ErrnoException).code === "ENOENT";
}

async function privateDirectory(path: string, create: boolean) {
  if (create) {
    await mkdir(path, { mode: 0o700 }).catch((error: unknown) => {
      if ((error as NodeJS.ErrnoException).code !== "EEXIST") throw error;
    });
  }
  const stat = await lstat(path).catch((error: unknown) => {
    if (!missing(error)) throw error;
  });
  if (!stat) {
    if (create) throw new Error("设备浏览器配置目录已被移除");
    return false;
  }
  if (!stat.isDirectory() || stat.uid !== process.getuid?.() || (stat.mode & 0o077) !== 0)
    throw new Error("设备浏览器配置目录不安全");
  return true;
}

async function deviceDirectory(
  options: Pick<DeviceProfileScope, "home" | "deviceId">,
  create: boolean,
) {
  if (!isAbsolute(options.home) || !options.deviceId || options.deviceId.length > 128)
    throw new Error("设备浏览器配置无效");
  const requested = resolve(options.home);
  const home = join(await realpath(dirname(requested)), basename(requested));
  if (!(await privateDirectory(home, false))) throw new Error("设备状态目录不存在");
  const parent = join(home, "browser-profiles");
  if (!(await privateDirectory(parent, create))) return;
  const root = join(parent, createHash("sha256").update(options.deviceId).digest("hex"));
  if (await privateDirectory(root, create)) return root;
}

function profilePaths(root: string, key: string) {
  return { root, site: join(root, key), lock: join(root, key + ".lock") };
}

/** 设备和站点各自独立。解绑时根据设备编号清理，包含已从启动参数移除的网站。 */
export async function deviceProfilePaths(options: DeviceProfileScope) {
  const root = await deviceDirectory(options, true);
  if (!root) throw new Error("设备浏览器配置目录不存在");
  return profilePaths(root, createHash("sha256").update(options.site).digest("hex"));
}

/** 本机身份撤销后调用。仍在使用的配置拒绝删除，调用方保留待清理状态并稍后重试。 */
export async function clearDeviceProfiles(home: string, deviceId: string) {
  const root = await deviceDirectory({ home, deviceId }, false);
  if (!root) return;
  for (const key of await readdir(root)) {
    if (!/^[a-f\d]{64}$/u.test(key)) continue;
    await withProfileLock(profilePaths(root, key), async (site) => {
      await rm(site, { recursive: true, force: true, maxRetries: 3 });
    });
  }
}

/** 按设备 ID 和站点锁定配置。宿主退出时管道关闭，内核释放文件锁。 */
export async function withDeviceProfile<T>(
  options: DeviceProfileScope,
  run: (site: string) => Promise<T>,
): Promise<T> {
  return withProfileLock(await deviceProfilePaths(options), run);
}

async function withProfileLock<T>(
  { root, site, lock }: ReturnType<typeof profilePaths>,
  run: (site: string) => Promise<T>,
): Promise<T> {
  const handle = await open(
    lock,
    constants.O_RDWR | constants.O_CREAT | constants.O_NOFOLLOW | constants.O_NONBLOCK,
    0o600,
  );
  try {
    const stat = await handle.stat();
    if (
      !stat.isFile() ||
      stat.nlink !== 1 ||
      stat.uid !== process.getuid?.() ||
      (stat.mode & 0o077) !== 0
    )
      throw new Error("设备浏览器锁文件不安全");
  } finally {
    await handle.close();
  }

  let markAcquired: ((locked: boolean) => void) | undefined;
  const acquired = new Promise<boolean>((complete) => {
    markAcquired = complete;
  });
  // 锁文件必须保留同一 inode。读取标准输入的命令在 Runner 退出后收到 EOF。
  const bsd = process.platform === "darwin";
  const holder = startProcess(
    {
      command: bsd ? "/usr/bin/lockf" : "/usr/bin/flock",
      args: [
        ...(bsd ? ["-k", "-n", "-t", "0"] : ["-n", "-E", "75"]),
        lock,
        "/bin/sh",
        "-c",
        "printf x; exec /bin/cat >/dev/null",
      ],
      cwd: root,
      env: { PATH: "/usr/bin:/bin" },
      timeoutMs: 3000,
      maxBytes: 8192,
    },
    (chunk) => markAcquired?.(chunk.toString() === "x"),
  );
  const deadline = setTimeout(() => void holder.stop(), holder.timeoutMs);
  try {
    const locked = await Promise.race([
      acquired,
      holder.done.then((error) => {
        if (error?.message === "本地进程退出，状态码 75")
          throw new DeviceBrowserFailure("limit", "此设备的站点浏览器正在使用");
        throw new Error("无法获取设备浏览器锁");
      }),
    ]);
    if (!locked) throw new Error("无法获取设备浏览器锁");
    clearTimeout(deadline);
    await privateDirectory(site, true);
    return await run(site);
  } finally {
    clearTimeout(deadline);
    await holder.close();
  }
}

/** 返回当前配置版本及可选目录。原子替换的记录也记录清除后的版本。 */
export async function currentProfile(
  site: string,
): Promise<{ revision: string; profile?: string }> {
  if (await privateDirectory(site, false)) {
    const handle = await open(
      join(site, "current"),
      constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK,
    ).catch((error: unknown) => {
      if (!missing(error)) throw error;
    });
    if (handle) {
      try {
        const stat = await handle.stat();
        if (
          !stat.isFile() ||
          stat.nlink > 1 ||
          stat.uid !== process.getuid?.() ||
          (stat.mode & 0o077) !== 0 ||
          stat.size > 44
        )
          throw new Error("设备浏览器配置记录不安全");
        const revision = await handle.readFile("utf8");
        if (!revisionPattern.test(revision)) throw new Error("设备浏览器配置记录无效");
        if (profilePattern.test(revision)) return { revision, profile: join(site, revision) };
        return { revision };
      } finally {
        await handle.close();
      }
    }
  }
  return { revision: "guest-" + basename(site) };
}

/** 创建专用登录目录。目录名也是该配置发布后的版本。 */
export async function newDeviceProfile(site: string) {
  const path = join(site, "profile-" + randomUUID());
  await mkdir(path, { mode: 0o700 });
  return path;
}

/** 只删除本站点的旧登录目录。配置被替换后调用，保留当前目录和版本文件。 */
export async function removeOtherProfiles(site: string, keep?: string) {
  for (const name of await readdir(site)) {
    const path = join(site, name);
    if (profilePattern.test(name) && path !== keep)
      await rm(path, { recursive: true, force: true, maxRetries: 3 });
  }
}

/** 从专用配置复制浏览器存储到本次会话。跳过旧会话、进程锁和浏览器首选项，禁止复制链接。 */
export async function copyDeviceProfile(source: string, target: string, signal: AbortSignal) {
  if (!(await privateDirectory(source, false))) throw new Error("设备浏览器配置已丢失");
  await cp(source, target, {
    recursive: true,
    mode: constants.COPYFILE_FICLONE,
    async filter(path) {
      signal.throwIfAborted();
      const name = basename(path);
      if (
        /^(?:Singleton.*|DevToolsActivePort|Sessions|(?:Current|Last) (?:Session|Tabs)|(?:Secure )?Preferences)$/u.test(
          name,
        )
      )
        return false;
      const stat = await lstat(path);
      if (
        !(stat.isDirectory() || (stat.isFile() && stat.nlink === 1)) ||
        stat.uid !== process.getuid?.()
      )
        throw new Error("设备浏览器配置含有不安全的文件");
      return true;
    },
  });
}

/** 原子发布新配置版本。省略 profile 时写入唯一的未登录版本，先使旧授权失效。 */
export async function publishDeviceProfile(site: string, profile?: string, signal?: AbortSignal) {
  const revision = profile ? basename(profile) : "guest-" + randomUUID();
  const marker = join(site, revision + ".current");
  const handle = await open(marker, "wx", 0o600);
  try {
    try {
      await handle.writeFile(revision);
      await handle.sync();
    } finally {
      await handle.close();
    }
    signal?.throwIfAborted();
    await rename(marker, join(site, "current"));
  } catch (error) {
    await rm(marker, { force: true });
    throw error;
  }
}
