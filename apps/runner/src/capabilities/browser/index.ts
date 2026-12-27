/** 任务使用的浏览器能力入口。只有部署者配置了专用程序和明确的 HTTPS origin 才提供工具。 */
import { accessSync, constants, statSync } from "node:fs";
import { isAbsolute } from "node:path";
import { publicHttpsOrigins } from "#runtime/public-network.ts";
import { browserSessionService } from "./session.ts";
import { browserUseDriver } from "./browser-use.ts";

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

/** 检查静态配置，不启动浏览器。缺少必需路径或站点时返回 undefined。 */
export function createBrowser(options: {
  botId: string;
  sessionId: string;
  python?: string | undefined;
  browserExecutable?: string | undefined;
  origins: readonly string[];
  allowActions: boolean;
}): Browser | undefined {
  const { botId, python, browserExecutable, allowActions } = options;
  const origins = publicHttpsOrigins(options.origins);
  if (!executable(python) || !executable(browserExecutable) || !origins) return;
  const driver = browserUseDriver({ botId, python, browserExecutable, origins, allowActions });
  return browserSessionService(driver, origins, allowActions);
}
