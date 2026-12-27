/** Browser Use 的本地 MCP 适配器。Python 只使用会话私有目录，工作区文件由 runner 的授权文件接口中转。 */
import { randomUUID } from "node:crypto";
import { addAbortListener } from "node:events";
import { constants } from "node:fs";
import { mkdir, mkdtemp, open, realpath, rm, unlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { basename, extname, join } from "node:path";
import { readWorkspaceFile, storeWorkspaceOutput } from "#machine/workspace.ts";
import { startLocalMcp, type LocalMcp, type LocalMcpResult } from "#runtime/local-mcp.ts";
import { startBrowserProxy } from "./proxy.ts";
import { BrowserActionError, type BrowserDriver, type BrowserOutput } from "./session.ts";
import { browserWorker } from "./worker.ts";

const browserRuntime = { startLocalMcp, startBrowserProxy };
const maxBytes = 20 * 1024 * 1024;
const downloadId = /^[a-f\d]{8}(?:-[a-f\d]{4}){3}-[a-f\d]{12}$/u;

function filename(raw: string): string {
  const name = basename(raw.replaceAll("\\", "/"))
    .replace(/[^\p{L}\p{N} ._()-]/gu, "_")
    .trim();
  if (!name || /^\.+$/u.test(name)) return "文件";
  const extension = extname(name);
  const stem = extension ? name.slice(0, -extension.length) : name;
  return [...stem].slice(0, 36).join("") + [...extension].slice(0, 12).join("");
}

function record(value: unknown): Record<string, unknown> | undefined {
  if (value && typeof value === "object" && !Array.isArray(value))
    return value as Record<string, unknown>;
}

async function saveDownload(
  botId: string,
  root: string,
  id: string,
  name: string,
  signal: AbortSignal,
) {
  const path = join(root, "downloads", id);
  const file = await open(path, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
  try {
    const stat = await file.stat();
    if (!stat.isFile() || stat.nlink !== 1 || stat.size > maxBytes)
      throw new BrowserActionError("网页下载必须是 20 MB 以内的普通文件");
    const data = await file.readFile();
    if (data.byteLength > maxBytes) throw new BrowserActionError("网页下载不能超过 20 MB");
    signal.throwIfAborted();
    const relativePath = await storeWorkspaceOutput(botId, filename(name), data);
    return { text: `已保存到工作区：${relativePath}` };
  } finally {
    await file.close();
    await unlink(path);
  }
}

async function output(botId: string, root: string, result: LocalMcpResult, signal: AbortSignal) {
  const value = record(JSON.parse(result.text) as unknown);
  if (!value || value.fatal) throw new Error("浏览器工作进程不可用");
  if (typeof value.error === "string") throw new BrowserActionError(value.error);
  if (value.file) {
    const file = record(value.file);
    if (typeof file?.id !== "string" || !downloadId.test(file.id) || typeof file.name !== "string")
      throw new Error("浏览器下载响应无效");
    try {
      return await saveDownload(botId, root, file.id, file.name, signal);
    } catch (error) {
      if (error instanceof BrowserActionError || signal.aborted) throw error;
      throw new BrowserActionError("网页下载未能保存到工作区");
    }
  }
  const text = typeof value.message === "string" ? value.message : JSON.stringify(value.data);
  if (typeof text !== "string") throw new Error("浏览器工作进程没有返回结果");
  if (!result.images?.length) return { text };
  const image = result.images[0];
  if (result.images.length !== 1 || image?.mime !== "image/jpeg" || image.data.length > 2_800_000)
    throw new Error("浏览器截图无效或超过大小上限");
  return { text, images: [image] } satisfies BrowserOutput;
}

/** 启动独立的代理和 MCP。浏览器配置由调用方准备，close 等待进程结束后删除本次会话目录。 */
export async function openBrowserWorker(
  options: {
    python: string;
    browserExecutable: string;
    origins: ReadonlySet<string>;
    allowActions: boolean;
    mode?: "device-read" | "device-login";
    prepareProfile?: (temporaryProfile: string) => Promise<string>;
    timeoutMs?: number;
  },
  signal: AbortSignal,
  runtime = browserRuntime,
) {
  signal.throwIfAborted();
  const root = await mkdtemp(join(await realpath(tmpdir()), "mb-bu-"));
  let proxy: Awaited<ReturnType<typeof startBrowserProxy>> | undefined;
  let client: LocalMcp | undefined;
  let closing: Promise<void> | undefined;

  function close() {
    return (closing ??= (async () => {
      // 等到代理和进程都关闭后再删文件，防止 Chromium 在已清理的位置重新创建文件。
      try {
        await Promise.all([proxy?.close(), client?.close()]);
      } finally {
        await rm(root, { recursive: true, force: true, maxRetries: 3 });
      }
    })());
  }

  try {
    const profile = join(root, "profile");
    const preparedProfile = options.prepareProfile
      ? await options.prepareProfile(profile)
      : profile;
    const folders = ["home", "config", "cache", "data"];
    if (!options.mode) folders.push("uploads", "downloads");
    await Promise.all(folders.map((name) => mkdir(join(root, name), { mode: 0o700 })));
    if (options.origins.size || options.mode)
      proxy = await runtime.startBrowserProxy(options.origins, undefined, !!options.mode);
    signal.throwIfAborted();
    const startup = new AbortController();
    // 首次调用的取消信号只管握手，后续调用各自传入本轮的信号。
    const abort = addAbortListener(signal, () => startup.abort());
    const mcp = (client = await runtime
      .startLocalMcp(
        {
          command: options.python,
          args: ["-I", "-B", "-u", "-c", browserWorker],
          cwd: root,
          env: {
            PATH: "/usr/bin:/bin",
            HOME: join(root, "home"),
            XDG_CONFIG_HOME: join(root, "config"),
            XDG_CACHE_HOME: join(root, "cache"),
            XDG_DATA_HOME: join(root, "data"),
            XDG_RUNTIME_DIR: root,
            TMPDIR: root,
            BH_RUNTIME_DIR: root,
            BH_TMP_DIR: root,
            BH_TAB_MARKER: "0",
            PYTHON_DOTENV_DISABLED: "1",
            ANONYMIZED_TELEMETRY: "false",
            BROWSER_USE_SETUP_LOGGING: "false",
            MINIBOT_BROWSER_EXECUTABLE: options.browserExecutable,
            MINIBOT_BROWSER_PROFILE: preparedProfile,
            MINIBOT_BROWSER_MODE: options.mode ?? "workspace",
            ...(proxy && {
              MINIBOT_BROWSER_PROXY: String(proxy.port),
              MINIBOT_BROWSER_DENY_PROXY: String(proxy.blockedPort),
            }),
            MINIBOT_BROWSER_ORIGINS: JSON.stringify([...options.origins]),
            MINIBOT_BROWSER_ACTIONS: options.allowActions ? "1" : "0",
          },
          timeoutMs: options.timeoutMs ?? 45_000,
          maxBytes: options.mode ? 2 * 1024 * 1024 : 64 * 1024 * 1024,
          clientName: "minibot-browser",
        },
        startup.signal,
      )
      .finally(() => abort[Symbol.dispose]()));
    signal.throwIfAborted();
    if (!mcp.tools.includes("browser")) throw new Error("未找到本地浏览器工具");
    return { root, mcp, close };
  } catch (error) {
    await close();
    throw error;
  }
}

/** 用指定的 Python 与 Chromium 打开工作环境的临时浏览器，文件经工作区授权接口传输。 */
export function browserUseDriver(
  options: {
    botId: string;
    python: string;
    browserExecutable: string;
    origins: ReadonlySet<string>;
    allowActions: boolean;
  },
  runtime = browserRuntime,
): BrowserDriver {
  return {
    async open(signal) {
      const { root, mcp, close } = await openBrowserWorker(options, signal, runtime);
      let uploadedBytes = 0;
      let uploadedCount = 0;
      return {
        async execute(args, operationSignal) {
          let request: Record<string, unknown> = args;
          if (args.op === "upload") {
            if (uploadedCount >= 32 || uploadedBytes >= maxBytes * 4)
              throw new BrowserActionError("本次浏览器会话的上传暂存已达到上限");
            const limit = Math.min(maxBytes, maxBytes * 4 - uploadedBytes);
            const file = await readWorkspaceFile(
              options.botId,
              args.path,
              limit,
              undefined,
              operationSignal,
            ).catch(() => {
              throw new BrowserActionError("无法读取此工作区文件");
            });
            if (!file.data) throw new BrowserActionError("此文件超过浏览器上传大小上限");
            operationSignal.throwIfAborted();
            const token = randomUUID().replaceAll("-", "");
            const name = filename(basename(args.path));
            const folder = join(root, "uploads", token);
            await mkdir(folder, { mode: 0o700 });
            await writeFile(join(folder, name), file.data, {
              mode: 0o600,
              flag: "wx",
              signal: operationSignal,
            });
            uploadedBytes += file.size;
            uploadedCount += 1;
            request = { op: args.op, ref: args.ref, staged: `${token}/${name}` };
          }
          const result = await mcp.call("browser", request, operationSignal);
          operationSignal.throwIfAborted();
          return output(options.botId, root, result, operationSignal);
        },
        close,
      };
    },
  };
}
