/**
 * 工作环境入口用部署者给的配置组装本地能力工厂。每次调用都创建当前任务专用的适配器，
 * 它们只收到所需路径和任务归属，不接收进程环境或任务令牌。
 */
import { accessSync, constants, statSync } from "node:fs";
import { isAbsolute } from "node:path";
import { workspaceBrowserOrigins } from "#runtime/browser-origins.ts";
import { createBrowser, type Browser } from "./browser/index.ts";
import { createOffice, type Office } from "./office/index.ts";

/** 一个任务可用的本地能力。Office 按次启动进程，浏览器实例由任务关闭。 */
export type JobCapabilities = { office?: Office | undefined; browser?: Browser | undefined };

/** 每次开始任务调用一次，同一 Bot 和会话里的不同任务也各用自己的能力实例。 */
export type CreateJobCapabilities = (scope: {
  botId: string;
  sessionId: string;
}) => JobCapabilities | undefined;

type Configuration = {
  officePython?: string | undefined;
  dsoffice?: string | undefined;
  node?: string | undefined;
  browserPython?: string | undefined;
  browserExecutable?: string | undefined;
  browserOrigins?: string | undefined;
  browserActions?: string | undefined;
};

function usableFile(path: string | undefined, mode: number): path is string {
  if (!path || !isAbsolute(path)) return false;
  try {
    if (!statSync(path).isFile()) return false;
    accessSync(path, mode);
    return true;
  } catch {
    // 文件可能不在本机或当前服务用户无权使用它。
    return false;
  }
}

function browserOptions(config: Configuration, report: (text: string) => void) {
  const {
    browserPython: python,
    browserExecutable,
    browserOrigins: allowed,
    browserActions,
  } = config;
  if ([python, browserExecutable, allowed, browserActions].every((value) => value === undefined))
    return;
  const origins = workspaceBrowserOrigins(allowed?.split(",").map((origin) => origin.trim()) ?? []);
  if (
    !usableFile(python, constants.X_OK) ||
    !usableFile(browserExecutable, constants.X_OK) ||
    !origins ||
    (browserActions !== undefined && browserActions !== "0" && browserActions !== "1")
  ) {
    report(
      "runner: 浏览器能力已停用，请核对 MINIBOT_BROWSER_PYTHON、MINIBOT_BROWSER_EXECUTABLE、MINIBOT_BROWSER_ORIGINS 和 MINIBOT_BROWSER_ACTIONS。",
    );
    return;
  }
  return {
    python,
    browserExecutable,
    origins: Object.freeze([...origins]),
    allowActions: browserActions === "1",
  };
}

/** 在启动时校验配置。配置或适配器不可用时只写诊断，任务仍可使用其他能力。 */
export function createCapabilitiesFactory(
  config: Configuration,
  report: (text: string) => void = console.error,
): CreateJobCapabilities | undefined {
  const node = usableFile(config.node, constants.X_OK) ? config.node : undefined;
  const python = usableFile(config.officePython, constants.X_OK) ? config.officePython : undefined;
  const dsoffice =
    node && usableFile(config.dsoffice, constants.R_OK) ? config.dsoffice : undefined;
  if (config.officePython !== undefined && !python)
    report("runner: Office 的 Python 能力已停用，请核对 MINIBOT_OFFICE_PYTHON。");
  if (config.dsoffice !== undefined && !dsoffice)
    report("runner: Office 的转换能力已停用，请核对 MINIBOT_DSOFFICE 和 MINIBOT_CAPABILITY_NODE。");
  const browserConfig = browserOptions(config, report);
  if (!python && !dsoffice && !browserConfig) return;

  const reported = new Set<string>();
  function available<T>(name: string, create: () => T | undefined): T | undefined {
    try {
      const capability = create();
      if (capability !== undefined) return capability;
    } catch {
      // 适配器的错误可能包含部署路径，只记录能力名称。
    }
    if (reported.has(name)) return;
    reported.add(name);
    report(`runner: 当前工作环境无法启用 ${name}。`);
  }

  return ({ botId, sessionId }) => {
    const office =
      python || dsoffice
        ? available("Office", () => createOffice({ botId, sessionId, python, dsoffice, node }))
        : undefined;
    const browser = browserConfig
      ? available("浏览器", () => createBrowser({ botId, sessionId, ...browserConfig }))
      : undefined;
    return office || browser ? { office, browser } : undefined;
  };
}
