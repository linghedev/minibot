/** 执行本机的一次性读取和人工登录。调用方负责核对设备权限和返回内容的去向。 */
import { realpath, rm } from "node:fs/promises";
import { basename, isAbsolute } from "node:path";
import { deviceBrowserReplySchema } from "@minibot/protocol";
import type { LocalMcpResult } from "#runtime/local-mcp.ts";
import { publicHttpsOrigins } from "#runtime/public-network.ts";
import { openBrowserWorker } from "./browser-use.ts";
import {
  copyDeviceProfile,
  currentProfile,
  deviceProfilePaths,
  DeviceBrowserFailure,
  newDeviceProfile,
  publishDeviceProfile,
  removeOtherProfiles,
  withDeviceProfile,
} from "./device-profile.ts";
import { allowedBrowserUrl } from "./origins.ts";

const READ_TIMEOUT_MS = 45_000;
const LOGIN_TIMEOUT_MS = 10 * 60_000;
const MAX_TEXT = 24_000;

/** 本机可信配置。home 是已初始化的设备状态目录，site 必须是规范化的唯一 HTTPS origin。 */
export type DeviceBrowserOptions = {
  python: string;
  browserExecutable: string;
  home: string;
  deviceId: string;
  site: string;
  expectedRevision?: string | undefined;
};

type Scope = Pick<DeviceBrowserOptions, "home" | "deviceId" | "site">;

function deviceOrigins(site: string): ReadonlySet<string> {
  const origins = publicHttpsOrigins([site]);
  if (!origins) throw new Error("设备浏览器只允许配置一个规范的 HTTPS 站点");
  return origins;
}

/** 接入和每次启动前都核对入口与真实路径。macOS 上 Edge 即使使用临时配置也可能反复请求系统钥匙串。 */
export async function deviceBrowserExecutable(entry: string) {
  if (!isAbsolute(entry)) throw new Error("设备浏览器必须使用本机绝对路径");
  const browserExecutable = await realpath(entry);
  if (
    process.platform === "darwin" &&
    [entry, browserExecutable].some(
      (path) =>
        /(?:^|\/)Microsoft Edge[^/]*\.app(?:\/|$)/iu.test(path) ||
        /^Microsoft Edge(?:$|[ ._-])/iu.test(basename(path)),
    )
  )
    throw new DeviceBrowserFailure(
      "unavailable",
      "macOS 设备浏览器不支持 Microsoft Edge，请配置专用 Chromium。",
    );
  return browserExecutable;
}

async function programs(options: DeviceBrowserOptions) {
  if (!isAbsolute(options.python)) throw new Error("设备浏览器的 Python 必须使用本机绝对路径");
  return {
    python: options.python,
    browserExecutable: await deviceBrowserExecutable(options.browserExecutable),
  };
}

function workerText(result: LocalMcpResult) {
  if (result.images) throw new Error("设备浏览器工作进程无法返回结果");
  const value = deviceBrowserReplySchema.parse(JSON.parse(result.text) as unknown);
  if ("error" in value) throw new Error(value.error);
  return value;
}

function excerpt(value: string) {
  const text = value.replace(/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/gu, (c) =>
    c === "\n" || c === "\t" ? c : "�",
  );
  const marker = "\n（已截断）";
  if (!text.trim()) throw new DeviceBrowserFailure("unavailable", "网页没有可供发送的文字。");
  if (text.length <= MAX_TEXT) return text;
  return text.slice(0, MAX_TEXT - marker.length).replace(/[\uD800-\uDBFF]$/u, "") + marker;
}

/** 导航一次，关闭浏览器并删除临时副本。仅在本机确认后返回至多 24000 个 UTF-16 码元。 */
export async function readDevicePage(
  options: DeviceBrowserOptions,
  url: string,
  signal: AbortSignal,
  review: (page: { url: string; text: string }) => Promise<boolean>,
): Promise<string> {
  const origins = deviceOrigins(options.site);
  const target = allowedBrowserUrl(url, origins);
  if (!target) throw new Error("只允许访问此设备已授权的 HTTPS 站点");
  const operation = AbortSignal.any([signal, AbortSignal.timeout(READ_TIMEOUT_MS)]);
  operation.throwIfAborted();
  return withDeviceProfile(options, async (site) => {
    const { revision, profile } = await currentProfile(site);
    if (options.expectedRevision !== undefined && options.expectedRevision !== revision)
      throw new DeviceBrowserFailure("changed", "设备浏览器登录状态已变更，请重新授权");
    const worker = await openBrowserWorker(
      {
        ...(await programs(options)),
        origins,
        allowActions: false,
        mode: "device-read",
        async prepareProfile(temporary) {
          if (profile) await copyDeviceProfile(profile, temporary, operation);
          return temporary;
        },
      },
      operation,
    );
    let content: ReturnType<typeof workerText>;
    try {
      content = workerText(
        await worker.mcp.call("browser", { op: "deviceRead", url: target.href }, operation),
      );
    } finally {
      await worker.close();
    }
    operation.throwIfAborted();
    const final = content.url && allowedBrowserUrl(content.url, origins);
    if (!final) throw new DeviceBrowserFailure("changed", "网页地址已变化，请核对站点。");
    const text = excerpt(content.message);
    // 先关闭浏览器并删除临时副本，保留站点锁直到本机完成确认，禁止确认途中替换账号。
    if (!(await review({ url: final.href, text })))
      throw new DeviceBrowserFailure("denied", "本机未同意发送网页摘录。");
    signal.throwIfAborted();
    if ((await currentProfile(site)).revision !== revision)
      throw new DeviceBrowserFailure("changed", "登录配置已变更。");
    return text;
  });
}

/** 仅供本机人工入口调用。关闭登录窗口并同意保存后替换配置，取消时保留上次的配置。 */
export async function loginDeviceBrowser(
  options: DeviceBrowserOptions,
  signal: AbortSignal,
  confirmSave: () => Promise<boolean>,
): Promise<void> {
  const origins = deviceOrigins(options.site);
  const operation = AbortSignal.any([signal, AbortSignal.timeout(LOGIN_TIMEOUT_MS)]);
  operation.throwIfAborted();
  await withDeviceProfile(options, async (site) => {
    operation.throwIfAborted();
    const profile = await newDeviceProfile(site);
    let published = false;
    try {
      const worker = await openBrowserWorker(
        {
          ...(await programs(options)),
          origins,
          allowActions: false,
          mode: "device-login",
          timeoutMs: LOGIN_TIMEOUT_MS,
          prepareProfile: () => Promise.resolve(profile),
        },
        operation,
      );
      try {
        workerText(await worker.mcp.call("browser", { op: "deviceLogin" }, operation));
      } finally {
        await worker.close();
      }
      operation.throwIfAborted();
      if (!(await confirmSave()))
        throw new DeviceBrowserFailure("cancelled", "未保存本次登录，原有配置不变。");
      await publishDeviceProfile(site, profile, operation);
      published = true;
      await removeOtherProfiles(site, profile);
    } finally {
      if (!published) await rm(profile, { recursive: true, force: true, maxRetries: 3 });
    }
  });
}

/** 删除指定设备和站点的登录配置。读取或人工登录进行中时拒绝清除。 */
export async function clearDeviceBrowser(options: Scope): Promise<void> {
  deviceOrigins(options.site);
  await withDeviceProfile(options, async (site) => {
    await publishDeviceProfile(site);
    await removeOtherProfiles(site);
  });
}

/** 返回可用于授权的当前配置版本。没有登录也有版本，读取时会在锁内再次比较。 */
export async function deviceBrowserRevision(options: Scope): Promise<string> {
  deviceOrigins(options.site);
  const { site } = await deviceProfilePaths(options);
  return (await currentProfile(site)).revision;
}
