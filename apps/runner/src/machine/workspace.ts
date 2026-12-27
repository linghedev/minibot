/**
 * 普通工具只能访问 Bot 的持久工作区。只读资源与工作文件分开，日志和记忆由基本工具按指定的绝对路径单独授权。
 * 模型给的路径先按授权范围归类，实际文件操作由 Seatbelt 和内核的 O_NOFOLLOW_ANY 限制。
 */
import { randomUUID } from "node:crypto";
import { lstat, mkdir, realpath, unlink } from "node:fs/promises";
import { basename, dirname, isAbsolute, join, relative, resolve, sep } from "node:path";
import { WORKSPACE_UNAVAILABLE, workspaceIsolationAvailable } from "#tools/bash.ts";
import { queued } from "#tools/shared.ts";
import { botDir, dataDir, isSafeId, memoryPath } from "./home.ts";
import { workspaceProcess } from "#tools/workspace-process.ts";

/** 供 Bot 使用的持久目录；同一 Bot 的各次任务共用。调用时尚未必存在。 */
export function workspaceDir(botId: string): string {
  if (!isSafeId(botId)) throw new Error("Bot id 含有不允许的字符");
  return join(botDir(botId), "workspace");
}

/** 工作环境给 Bot 提供的只读资源目录；不同 Bot 的附件和成员技能分开保存。 */
export function workspaceResourcesDir(botId: string): string {
  return join(dirname(workspaceDir(botId)), "workspace-resources");
}

const builtinDir = join(dataDir, "builtin-skills");
const MAX_BYTES = 20 * 1024 * 1024;

async function ensureDirectory(parent: string, name: string): Promise<string> {
  const path = join(parent, name);
  try {
    await mkdir(path, { mode: 0o700 });
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "EEXIST") throw error;
  }
  if (!(await lstat(path)).isDirectory() || (await realpath(path)) !== path)
    throw new Error("工作环境目录无效或名称与分配不一致");
  return path;
}

/** 解析配置的数据目录并创建当前 Bot 的两个固定目录。绝不通过链接选定 Bot 的目录。 */
export async function prepareWorkspace(botId: string) {
  workspaceDir(botId);
  if (!workspaceIsolationAvailable()) throw new Error(WORKSPACE_UNAVAILABLE);
  await mkdir(dataDir, { recursive: true, mode: 0o700 });
  const data = await realpath(dataDir);
  const bots = await ensureDirectory(data, "bots");
  const bot = await ensureDirectory(bots, botId);
  const work = await ensureDirectory(bot, "workspace");
  const resources = await ensureDirectory(bot, "workspace-resources");
  return { data, bot, work, resources };
}

function inside(path: string, root: string): string | undefined {
  const rest = relative(root, path);
  return rest === ".." || rest.startsWith(".." + sep) || isAbsolute(rest) ? undefined : rest;
}

/** 一个任务的基础文件工具可以额外访问的路径；写路径只额外允许当前 Bot 的记忆。 */
export type WorkspaceAccess = { kind: "read" | "write"; sessionId?: string };

async function target(botId: string, raw: string, access?: WorkspaceAccess) {
  const workspace = await prepareWorkspace(botId);
  if (!raw || raw.includes("\0") || raw === "~" || raw.startsWith("~/"))
    throw new Error("请提供工作区内的文件路径");
  const work = resolve(workspaceDir(botId));
  const path = isAbsolute(raw) ? resolve(raw) : resolve(work, raw);
  const inWork = inside(path, work) ?? (isAbsolute(raw) ? inside(path, workspace.work) : undefined);
  if (inWork !== undefined)
    return {
      bot: workspace.bot,
      path: join(workspace.work, inWork),
      root: workspace.work,
      allow: "subpath" as const,
    };
  const botMemory = join(workspace.bot, "memory.md");
  if (access && (path === resolve(memoryPath(botId)) || path === botMemory))
    return { bot: workspace.bot, path: botMemory, root: workspace.bot, allow: "literal" as const };
  if (access?.kind === "read") {
    const resources = resolve(workspaceResourcesDir(botId));
    const inResources = inside(path, resources) ?? inside(path, workspace.resources);
    if (inResources !== undefined)
      return {
        bot: workspace.bot,
        path: join(workspace.resources, inResources),
        root: workspace.resources,
        allow: "subpath" as const,
      };
    const builtin = join(workspace.data, "builtin-skills");
    const inBuiltin = inside(path, resolve(builtinDir)) ?? inside(path, builtin);
    if (inBuiltin !== undefined)
      return {
        bot: workspace.bot,
        path: join(builtin, inBuiltin),
        root: builtin,
        allow: "subpath" as const,
      };
    if (access.sessionId && isSafeId(access.sessionId)) {
      const suffix = join("sessions", `${access.sessionId}.jsonl`);
      const session = join(workspace.bot, suffix);
      if (path === resolve(botDir(botId), suffix) || path === session)
        return {
          bot: workspace.bot,
          path: session,
          root: workspace.bot,
          allow: "literal" as const,
        };
    }
  }
  throw new Error("路径超出 Bot 的工作区");
}

type Target = { path: string; root: string; allow: "literal" | "subpath" };
type WritableTarget = Target & { bot: string };

async function fileProcess(
  file: Target,
  request: object,
  options: {
    temp?: string;
    exclusive?: boolean;
    outputBytes?: number;
    signal?: AbortSignal;
    mutate?: boolean;
  } = {},
): Promise<string> {
  const { signal, temp, exclusive, outputBytes, mutate } = options;
  return workspaceProcess.run(
    {
      kind: "file",
      allow: file.allow,
      path: file.path,
      root: file.root,
      input: JSON.stringify({ ...request, path: file.path }),
      ...(temp && { temp }),
      ...(exclusive && { exclusive }),
      ...(outputBytes && { outputBytes }),
      ...(mutate && { mutate }),
    },
    signal,
  );
}

/** 读已授权的普通文件；大于上限时只返回长度，不把文件内容读进 runner。 */
export async function readWorkspaceFile(
  botId: string,
  path: string,
  max: number,
  access?: WorkspaceAccess,
  signal?: AbortSignal,
): Promise<{ path: string; size: number; executable: boolean; data?: Buffer }> {
  const file = await target(botId, path, access);
  const result = JSON.parse(
    await fileProcess(
      file,
      { action: "read", max },
      {
        outputBytes: Math.ceil(max / 3) * 4 + 65536,
        ...(signal && { signal }),
      },
    ),
  ) as { size: number; executable?: number; data?: string };
  return {
    path: file.path,
    size: result.size,
    executable: Boolean(result.executable),
    ...(result.data !== undefined && { data: Buffer.from(result.data, "base64") }),
  };
}

/** 列出工作区中的目录内容，只提供递归打包所需的名称与文件类型。 */
export async function listWorkspaceDirectory(botId: string, path: string, signal?: AbortSignal) {
  const file = await target(botId, path);
  const list = JSON.parse(
    await fileProcess(
      file,
      { action: "list" },
      {
        outputBytes: 2 * 1024 * 1024,
        ...(signal && { signal }),
      },
    ),
  ) as [string, "directory" | "file" | "symlink" | "special"][];
  return list.map(([name, kind]) => ({ name: Buffer.from(name, "base64").toString("utf8"), kind }));
}

async function storeFile(
  file: WritableTarget,
  bytes: Uint8Array,
  options: { exclusive?: boolean; executable?: boolean; signal?: AbortSignal } = {},
) {
  if (bytes.byteLength > MAX_BYTES) throw new Error("文件不能超过 20 MB");
  // 临时文件放在命令和文件工具均无法读取的目录里，取消时也不会暴露半份内容。
  const staging = await ensureDirectory(file.bot, "workspace-staging");
  const temp = join(staging, `.minibot-${randomUUID()}.part`);
  try {
    await fileProcess(
      file,
      {
        action: options.exclusive ? "import" : "write",
        data: Buffer.from(bytes).toString("base64"),
        temp,
        root: file.allow === "subpath" ? file.root : undefined,
        mode: options.executable ? 0o700 : 0o600,
      },
      { ...options, temp },
    );
  } finally {
    await unlink(temp).catch((error: NodeJS.ErrnoException) => {
      if (error.code !== "ENOENT") throw error;
    });
  }
  return file.path;
}

/** 以原子替换保存文件，只允许工作文件和指定的 Bot 记忆文件。 */
export async function writeWorkspaceFile(
  botId: string,
  path: string,
  bytes: Uint8Array,
  signal?: AbortSignal,
): Promise<string> {
  const file = await target(botId, path, { kind: "write" });
  return storeFile(file, bytes, { ...(signal && { signal }) });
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
  await storeFile(await target(botId, path), bytes, { exclusive: true });
  return path;
}

/** 给互相可能修改同一 Bot 文件的工具排队，避免文本编辑与命令交错。 */
export function workspaceOperation<T>(botId: string, operation: () => Promise<T>): Promise<T> {
  return queued(workspaceDir(botId), operation);
}

/** 由可信的附件和成员技能下载入口保存只读资源。路径必须相对资源目录。 */
export async function writeWorkspaceResource(
  botId: string,
  path: string,
  bytes: Uint8Array,
  executable = false,
): Promise<string> {
  const { bot, resources } = await prepareWorkspace(botId);
  if (
    isAbsolute(path) ||
    !path ||
    path.split("/").some((part) => !part || part === "." || part === "..")
  )
    throw new Error("资源路径无效");
  return storeFile({ bot, path: join(resources, path), root: resources, allow: "subpath" }, bytes, {
    executable,
  });
}

/** 附件清理只扫描当前 Bot 的缓存。 */
export async function listAttachmentCache(
  botId: string,
): Promise<{ name: string; size: number; mtimeMs: number }[]> {
  const { resources } = await prepareWorkspace(botId);
  const root = await ensureDirectory(resources, "attachments");
  return JSON.parse(
    await fileProcess({ path: root, root, allow: "subpath" }, { action: "cache-list" }),
  );
}

/** 清理或更新附件缓存目录的时间戳；消息 id 由可信任务上下文提供。 */
export async function changeAttachmentCache(
  botId: string,
  action: "remove" | "touch",
  names: string[],
): Promise<void> {
  if (!names.length) return;
  const { resources } = await prepareWorkspace(botId);
  const root = await ensureDirectory(resources, "attachments");
  await fileProcess(
    { path: root, root, allow: "subpath" },
    { action: `cache-${action}`, names },
    { mutate: true },
  );
}

/** 检查命令即将访问的目录，不允许用已存在的硬链接或特殊文件跨越进程的路径权限。 */
export async function checkWorkspaceForCommand(root: string, signal?: AbortSignal): Promise<void> {
  await fileProcess(
    { path: root, root, allow: "subpath" },
    { action: "scan", remaining: 50_000 },
    {
      ...(signal && { signal }),
    },
  );
}

/**
 * 将已获准的设备文件按操作 ID 原子保存，返回工作区相对路径。
 * 相同内容的重传可复用现有文件，拒绝覆盖不同内容和任何链接。
 */
export async function importDeviceFile(
  botId: string,
  operationId: string,
  name: string,
  data: Uint8Array,
): Promise<string> {
  const path = workspaceDevicePath(operationId, name);
  return workspaceOperation(botId, async () => {
    await storeFile(await target(botId, path), data, { exclusive: true });
    return path;
  });
}

/** 进程恢复时按原操作号核对已经导入的文件，避免重新访问设备。 */
export function workspaceDevicePath(operationId: string, name: string) {
  if (!isSafeId(operationId)) throw new Error("设备操作 id 含有不允许的字符");
  const clean = basename(name)
    .replace(/[^\p{L}\p{N} ._()-]/gu, "_")
    .trim();
  let filename = "";
  for (const char of clean) {
    if (Buffer.byteLength(filename + char) > 200) break;
    filename += char;
  }
  return join("device", operationId, !filename || /^\.+$/.test(filename) ? "file" : filename);
}
