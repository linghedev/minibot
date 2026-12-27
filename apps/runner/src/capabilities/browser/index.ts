/** 工作环境与设备的浏览器能力入口。工作环境可选填站点列表，设备的登录资料始终按站点隔离。 */
import { accessSync, constants, statSync } from "node:fs";
import { isAbsolute } from "node:path";
import { workspaceBrowserOrigins } from "#runtime/browser-origins.ts";
import { browserSessionService } from "./session.ts";
import { browserUseDriver } from "./browser-use.ts";

/** 设备入口各次调用独立执行，登录和清除只能由本机人工入口触发。 */
export {
  clearDeviceBrowser,
  deviceBrowserExecutable,
  deviceBrowserRevision,
  type DeviceBrowserOptions,
  loginDeviceBrowser,
  readDevicePage,
} from "./device-browser.ts";
export { clearDeviceProfiles, DeviceBrowserFailure } from "./device-profile.ts";

/** 一个任务的浏览器实例。任务结束时调用 close 等待进程和临时目录释放。 */
export type Browser = ReturnType<typeof browserSessionService>;

function executable(path: string | undefined): path is string {
  if (!path || !isAbsolute(path)) return false;
  try {
    accessSync(path, constants.X_OK);
    return statSync(path).isFile();
  } catch {
    // 未安装或不可执行时，任务无需浏览器仍可继续。
    return false;
  }
}

/** 检查静态配置，不启动浏览器。缺少必需路径或站点列表无效时返回 undefined。 */
export function createBrowser(options: {
  botId: string;
  sessionId: string;
  python?: string | undefined;
  browserExecutable?: string | undefined;
  origins: readonly string[];
  allowActions: boolean;
}): Browser | undefined {
  const { botId, python, browserExecutable, allowActions } = options;
  const origins = workspaceBrowserOrigins(options.origins);
  if (!executable(python) || !executable(browserExecutable) || !origins) return;
  const driver = browserUseDriver({ botId, python, browserExecutable, origins, allowActions });
  return browserSessionService(driver, origins, allowActions);
}
