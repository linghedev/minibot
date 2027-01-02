/**
 * Bot 的持久工作区和随任务下载的资源。工作区是相对路径的起点，不是访问边界：
 * 文件工具按 runner 账号的权限读写本机任意路径，和 `bash` 一致。
 */
import { randomUUID } from "node:crypto";
import { constants } from "node:fs";
import {
  link,
  lstat,
  mkdir,
  open,
  readdir,
  readFile,
  realpath,
  rename,
  rm,
  utimes,
  writeFile,
} from "node:fs/promises";
import { homedir } from "node:os";
import { basename, dirname, isAbsolute, join, resolve } from "node:path";
import { queued } from "#tools/shared.ts";
import { botDir, isSafeId } from "./home.ts";

const MAX_BYTES = 20 * 1024 * 1024;

const errorCode = (error: unknown) => (error as NodeJS.ErrnoException).code;

/** 供 Bot 使用的持久目录；同一 Bot 的各次任务共用。调用时尚未必存在。 */
export function workspaceDir(botId: string): string {
  if (!isSafeId(botId)) throw new Error("Bot id 含有不允许的字符");
  return join(botDir(botId), "workspace");
}

/** 下载的附件和成员技能所在的目录，不同 Bot 分开保存。 */
export function workspaceResourcesDir(botId: string): string {
  return join(dirname(workspaceDir(botId)), "workspace-resources");
}

/** 创建当前 Bot 的工作区和资源目录，返回它们的真实路径。 */
export async function prepareWorkspace(botId: string) {
  const [work, resources] = await Promise.all(
    [workspaceDir(botId), workspaceResourcesDir(botId)].map(async (path) => {
      await mkdir(path, { recursive: true, mode: 0o700 });
      return realpath(path);
    }),
  );
  return { work: work!, resources: resources! };
}

function locate(botId: string, raw: string): string {
  if (!raw || raw.includes("\0")) throw new Error("请提供文件路径");
  if (raw === "~" || raw.startsWith("~/")) return join(homedir(), raw.slice(1));
  return resolve(workspaceDir(botId), raw);
}

/**
 * 读普通文件；大于上限时只返回长度，不把文件内容读进 runner。
 * @throws 不存在、是目录、是管道等特殊文件或没有权限时抛错
 */
export async function readWorkspaceFile(
  botId: string,
  raw: string,
  max: number,
  signal?: AbortSignal,
): Promise<{ path: string; size: number; executable: boolean; data?: Buffer }> {
  const path = locate(botId, raw);
  // 不带 O_NONBLOCK 时，打开没有写入方的管道会一直等。
  const file = await open(path, constants.O_RDONLY | constants.O_NONBLOCK).catch(
    (error: unknown) => {
      if (errorCode(error) === "ENOENT") throw new Error(`${raw} 不存在`, { cause: error });
      throw new Error(`无法打开文件：${(error as Error).message}`, { cause: error });
    },
  );
  try {
    const info = await file.stat();
    if (info.isDirectory()) throw new Error(`${raw} 是一个目录`);
    if (!info.isFile()) throw new Error(`${raw} 不是普通文件`);
    const executable = (info.mode & 0o111) !== 0;
    if (info.size > max) return { path, size: info.size, executable };
    // /proc 里的文件长度写的是 0，读取期间文件也可能变长，以实际读到的为准。
    const chunks: Buffer[] = [];
    let size = 0;
    while (size <= max) {
      signal?.throwIfAborted();
      const { bytesRead, buffer } = await file.read(Buffer.alloc(65_536), 0, 65_536, null);
      if (!bytesRead) break;
      chunks.push(buffer.subarray(0, bytesRead));
      size += bytesRead;
    }
    return { path, size, executable, ...(size <= max && { data: Buffer.concat(chunks, size) }) };
  } finally {
    await file.close();
  }
}

/** 列出目录内容，只提供递归打包所需的名称与文件类型。 */
export async function listWorkspaceDirectory(botId: string, raw: string) {
  const entries = await readdir(locate(botId, raw), { withFileTypes: true }).catch(
    (error: unknown) => {
      throw new Error(`无法打开目录：${(error as Error).message}`, { cause: error });
    },
  );
  return entries.map((entry) => ({
    name: entry.name,
    kind: entry.isDirectory()
      ? ("directory" as const)
      : entry.isSymbolicLink()
        ? ("symlink" as const)
        : entry.isFile()
          ? ("file" as const)
          : ("special" as const),
  }));
}

/** 写入文件并返回绝对路径，父目录不存在时创建。已有文件原地改写，保留权限、所有者和链接。 */
export async function writeWorkspaceFile(
  botId: string,
  raw: string,
  bytes: Uint8Array,
): Promise<string> {
  const path = locate(botId, raw);
  if (bytes.byteLength > MAX_BYTES) throw new Error("文件不能超过 20 MB");
  await mkdir(dirname(path), { recursive: true });
  await writeFile(path, bytes);
  return path;
}

// 先写旁边的临时文件再放到位，其他任务不会读到半份内容。
async function place(
  path: string,
  bytes: Uint8Array,
  mode: number,
  commit: (temp: string) => Promise<void>,
) {
  if (bytes.byteLength > MAX_BYTES) throw new Error("文件不能超过 20 MB");
  await mkdir(dirname(path), { recursive: true, mode: 0o700 });
  const temp = join(dirname(path), `.minibot-${randomUUID()}.part`);
  try {
    await writeFile(temp, bytes, { flag: "wx", mode });
    await commit(temp);
  } finally {
    await rm(temp, { force: true });
  }
}

// 目标已存在时不覆盖：内容相同算成功，不同则抛错。
function placeNew(path: string, bytes: Uint8Array) {
  return place(path, bytes, 0o600, async (temp) => {
    try {
      await link(temp, path);
    } catch (error) {
      if (errorCode(error) !== "EEXIST") throw error;
      if (!(await readFile(path)).equals(bytes))
        throw new Error("设备文件已经存在且内容不同", { cause: error });
    }
  });
}

/** 将当前能力生成的普通文件原子导入独立的成果目录，返回可交付的工作区相对路径。 */
export async function storeWorkspaceOutput(
  botId: string,
  name: string,
  bytes: Uint8Array,
): Promise<string> {
  if (
    !name ||
    name !== name.trim() ||
    /^\.+$/.test(name) ||
    /[/\\\p{Cc}\p{Cf}\p{Cs}]/u.test(name) ||
    Buffer.byteLength(name) > 200
  )
    throw new Error("成果名称须为单个文件名");
  const path = join("outputs", randomUUID(), name);
  const { work } = await prepareWorkspace(botId);
  await placeNew(join(work, path), bytes);
  return path;
}

/** 给互相可能修改同一 Bot 文件的工具排队，避免几次文本编辑交错。 */
export function workspaceOperation<T>(botId: string, operation: () => Promise<T>): Promise<T> {
  return queued(workspaceDir(botId), operation);
}

/** 由附件和成员技能的下载入口保存资源。路径必须相对资源目录。 */
export async function writeWorkspaceResource(
  botId: string,
  path: string,
  bytes: Uint8Array,
  executable = false,
): Promise<string> {
  if (
    isAbsolute(path) ||
    !path ||
    path.split("/").some((part) => !part || part === "." || part === "..")
  )
    throw new Error("资源路径无效");
  const { resources } = await prepareWorkspace(botId);
  const target = join(resources, path);
  await place(target, bytes, executable ? 0o700 : 0o600, (temp) => rename(temp, target));
  return target;
}

async function directorySize(path: string): Promise<number> {
  let size = 0;
  for (const entry of await readdir(path, { withFileTypes: true })) {
    const child = join(path, entry.name);
    if (entry.isDirectory()) size += await directorySize(child);
    else if (entry.isFile()) size += (await lstat(child)).size;
  }
  return size;
}

/** 列出当前 Bot 附件缓存里的消息目录。 */
export async function listAttachmentCache(
  botId: string,
): Promise<{ name: string; size: number; mtimeMs: number }[]> {
  const root = join(workspaceResourcesDir(botId), "attachments");
  const entries = await readdir(root, { withFileTypes: true }).catch((error: unknown) => {
    if (errorCode(error) === "ENOENT") return [];
    throw error;
  });
  return Promise.all(
    entries
      .filter((entry) => entry.isDirectory() && isSafeId(entry.name))
      .map(async ({ name }) => {
        const path = join(root, name);
        const { mtimeMs } = await lstat(path);
        return { name, size: await directorySize(path), mtimeMs };
      }),
  );
}

/** 清理附件缓存目录或更新它们的时间戳。已经不在的目录跳过。 */
export async function changeAttachmentCache(
  botId: string,
  action: "remove" | "touch",
  names: string[],
): Promise<void> {
  const root = join(workspaceResourcesDir(botId), "attachments");
  const now = new Date();
  for (const name of names) {
    if (!isSafeId(name)) throw new Error("附件缓存名称无效");
    const path = join(root, name);
    if (action === "remove") await rm(path, { recursive: true, force: true });
    else
      await utimes(path, now, now).catch((error: unknown) => {
        if (errorCode(error) !== "ENOENT") throw error;
      });
  }
}

/** 将已获准的设备文件按操作 ID 原子保存，返回绝对路径。相同内容的重传复用现有文件，不同内容抛错。 */
export async function importDeviceFile(
  botId: string,
  operationId: string,
  name: string,
  data: Uint8Array,
): Promise<string> {
  const path = workspaceDevicePath(botId, operationId, name);
  await placeNew(path, data);
  return path;
}

/**
 * 设备文件副本的路径，进程恢复时按原操作号核对，避免重新访问设备。
 * 放在工作区旁边的 `device` 目录：在工作区里搜索或列目录时碰不到，个人设备的内容不会随命令输出进入共享记录。
 * 目录名要和协议里 `usesDeviceCopy` 认的一致，直接访问它的步骤才会被隐藏。
 */
export function workspaceDevicePath(botId: string, operationId: string, name: string) {
  if (!isSafeId(operationId)) throw new Error("设备操作 id 含有不允许的字符");
  const clean = basename(name)
    .replace(/[^\p{L}\p{N} ._()-]/gu, "_")
    .trim();
  let filename = "";
  for (const char of clean) {
    if (Buffer.byteLength(filename + char) > 200) break;
    filename += char;
  }
  return join(
    dirname(workspaceDir(botId)),
    "device",
    operationId,
    !filename || /^\.+$/.test(filename) ? "file" : filename,
  );
}
