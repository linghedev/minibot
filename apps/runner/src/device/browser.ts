/** 本机专用浏览器的两个入口。登录和清除只由设备所有者在本机发起，远程调用只可读取具体网页。 */
import { browserSiteSchema, type ComputerAccess, type DeviceOutcome } from "@minibot/protocol";
import {
  clearDeviceBrowser,
  DeviceBrowserFailure,
  deviceBrowserRevision,
  loginDeviceBrowser,
  readDevicePage,
} from "#capabilities/browser/index.ts";
import { componentConfiguration } from "#cli/component-state.ts";
import { dataDir } from "#machine/home.ts";
import { DeviceFailure, DeviceSetupError, type LocalPolicy } from "./policy.ts";
import { deviceState } from "./state.ts";

/** CLI 和桌面端在核对站点与已有设备身份后调用。清除不依赖浏览器组件仍在本机。 */
export async function manageDeviceBrowser(input: {
  home: string;
  deviceId: string;
  site: string;
  action: "login" | "clear";
  confirmSave?: ((signal: AbortSignal) => Promise<boolean>) | undefined;
  signal: AbortSignal;
}): Promise<void> {
  const { home, deviceId, signal } = input;
  const site = browserSiteSchema.parse(input.site);
  signal.throwIfAborted();
  try {
    if (input.action === "clear") return await clearDeviceBrowser({ home, deviceId, site });
    const { environment } = await componentConfiguration(dataDir, {
      ...process.env,
      MINIBOT_BROWSER_ORIGINS: site,
      MINIBOT_BROWSER_ACTIONS: "0",
    });
    const python = environment.MINIBOT_BROWSER_PYTHON;
    const browserExecutable = environment.MINIBOT_BROWSER_EXECUTABLE;
    if (!python || !browserExecutable)
      throw new DeviceSetupError("请先启用 browser 组件并设置 MINIBOT_BROWSER_EXECUTABLE。");
    const state = deviceState(home);
    if (state.isRevoked(deviceId)) throw new DeviceSetupError("该设备已停用。");
    const save = input.confirmSave;
    if (!save) throw new DeviceSetupError("保存登录需要在本机确认。");
    const revoke = new AbortController();
    const operation = AbortSignal.any([signal, revoke.signal, AbortSignal.timeout(10 * 60_000)]);
    // 登录进程不连接 Server。常驻进程收到解绑通知时，在本机写入同一个撤销标记。
    const watcher = setInterval(() => {
      try {
        if (state.isRevoked(deviceId) || state.load()?.deviceId !== deviceId) revoke.abort();
      } catch {
        // 身份目录无法核对时终止登录，不保留在此期间取得的配置。
        revoke.abort();
      }
    }, 250);
    try {
      await loginDeviceBrowser({ home, deviceId, site, python, browserExecutable }, operation, () =>
        save(operation),
      );
    } finally {
      clearInterval(watcher);
    }
    if (state.isRevoked(deviceId)) {
      await clearDeviceBrowser({ home, deviceId, site });
      throw new DeviceSetupError("该设备已停用。");
    }
  } catch (error) {
    if (error instanceof DeviceSetupError) throw error;
    if (error instanceof DeviceBrowserFailure) throw new DeviceSetupError(error.message);
    throw new DeviceSetupError(
      "无法管理网站登录状态。请先关闭正在使用这个网站的设备浏览器，再重试。",
    );
  }
}

/** 预检只核对地址和策略。访问网络需要等到收到匹配的执行指令。 */
export function deviceBrowserTarget(local: LocalPolicy, url: string) {
  const site = new URL(url).origin;
  if (!local.browser || !local.policy.browserSites?.includes(site))
    throw new DeviceFailure("denied");
  const { revisions, ...options } = local.browser;
  const expectedRevision = revisions.get(site);
  if (!expectedRevision) throw new DeviceFailure("denied");
  return { ...options, site, expectedRevision };
}

/** 登录版本变化后，原进程只能拒绝请求。重新连接时由设备重新声明策略。 */
export async function prepareDeviceBrowser(local: LocalPolicy, url: string, fingerprint: string) {
  const options = deviceBrowserTarget(local, url);
  if ((await deviceBrowserRevision(options)) !== options.expectedRevision)
    throw new DeviceFailure("changed");
  return { target: url, fingerprint };
}

/** 本机确认只收到待发送的摘录和经过认证的目标信息。取消后必须立即关闭本机确认。 */
export type ReviewBrowser = (
  input: Pick<ComputerAccess, "botName" | "memberName" | "chatName" | "model"> & {
    operationId: string;
    url: string;
    text: string;
  },
  signal: AbortSignal,
) => Promise<boolean>;

/** 即使网站已有持续授权，仍须在本机核对实际摘录。引擎的原始异常不交给 Server。 */
export async function executeDeviceBrowser(
  local: LocalPolicy,
  url: string,
  signal: AbortSignal,
  operationId: string,
  { botName, memberName, chatName, model }: ComputerAccess,
  review: ReviewBrowser,
): Promise<DeviceOutcome> {
  const options = deviceBrowserTarget(local, url);
  try {
    const text = await readDevicePage(options, url, signal, async (page) => {
      const approval = AbortSignal.any([signal, AbortSignal.timeout(180_000)]);
      const allowed = await review(
        { ...page, operationId, botName, memberName, chatName, model },
        approval,
      );
      if (approval.aborted) throw new DeviceFailure("expired");
      return allowed;
    });
    signal.throwIfAborted();
    return { kind: "text", text };
  } catch (error) {
    if (error instanceof DeviceFailure) throw error;
    if (error instanceof DeviceBrowserFailure) throw new DeviceFailure(error.code);
    throw new DeviceFailure("failed");
  }
}
