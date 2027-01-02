/** 工作环境启动和 status 只读组件目录。显式配置优先，任何单项配置损坏时都关闭相应能力。 */
import { constants } from "node:fs";
import { workspaceEngineEnv } from "@minibot/service";
import { workspaceBrowserOrigins } from "#runtime/browser-origins.ts";
import { officeIsolationAvailable } from "#runtime/isolation.ts";
import {
  componentDirectory,
  componentInstallations,
  componentNode,
  engineFile,
  managedEngine,
  type ComponentName,
} from "./component-store.ts";

/** 组件帮助和状态共用完整的设备启动参数，避免把示例当作已授予的权限。 */
export const computerSetup =
  "电脑操作需要 Apple 芯片的 Mac，完整功能需要 macOS 14.2 或更新版本。由设备所有者在本机终端安装并启用 computer。首次使用时用 components permissions computer 申请系统权限，用 components doctor computer 自检。\n  minibot runner device --server URL --root /专用绝对目录 --allow computer --computer-app com.apple.TextEdit";

const notInstalled = {
  engine: undefined,
  node: undefined,
  enabled: false,
  status: "托管组件未安装",
};
type LocalComponent = {
  engine: string | undefined;
  node: string | undefined;
  enabled: boolean;
  status: string;
};

async function localComponent(
  directory: Awaited<ReturnType<typeof componentDirectory>> | null,
  name: ComponentName,
): Promise<LocalComponent> {
  const unreadable = {
    ...notInstalled,
    status: "无法读取托管组件状态，请检查 MINIBOT_HOME/components",
  };
  if (directory === null) return unreadable;
  if (!directory) return notInstalled;
  try {
    const { installations, damaged } = await componentInstallations(directory, name);
    const ready = installations.filter((item) => item.readyAt !== undefined);
    const installation = ready.find((item) => item.enabled) ?? ready[0];
    if (!installation) {
      if (damaged) return { ...notInstalled, status: "托管安装记录损坏或不安全" };
      return installations.length
        ? { ...notInstalled, status: "托管组件安装未完成" }
        : notInstalled;
    }
    const engine = await managedEngine(installation.path, name);
    const status = !engine
      ? "托管安装缺少可用的引擎入口"
      : installation.enabled
        ? "托管组件已启用"
        : "托管组件已安装，待 enable";
    return {
      engine: installation.enabled ? engine : undefined,
      node: installation.node,
      enabled: installation.enabled,
      status: damaged ? `${status}，另有安装记录损坏或不安全` : status,
    };
  } catch {
    // 目录可能已被其他组件命令移除，或当前服务用户无权读取。
    return unreadable;
  }
}

function selectedFile(explicit: string | undefined, managed: string | undefined, mode: number) {
  return explicit === undefined ? Promise.resolve(managed) : engineFile(explicit, mode);
}

function pathIssue(key: string, explicit: string | undefined, managed?: LocalComponent): string {
  if (explicit !== undefined) return `${key} 指定的文件不可用`;
  if (managed?.enabled) return "托管安装的引擎入口不可用";
  return managed ? `请启用托管组件或配置 ${key}` : `缺少 ${key}`;
}

function availability(explicit: string | undefined, issues: string[], detail = "可用"): string {
  if (issues.length) return `当前不可用（${issues.join("，")}）`;
  return explicit === undefined ? detail : `外部配置${detail}`;
}

/** 启动、状态和自检共用解析结果。environment 只含通过检查的配置，reports 区分未启用和配置出错。 */
export async function componentConfiguration(dataDir: string, input: NodeJS.ProcessEnv) {
  const config = workspaceEngineEnv(input);
  const directory = await componentDirectory(dataDir).catch(() => null);
  const [office, render, browser] = await Promise.all([
    localComponent(directory, "office"),
    localComponent(directory, "office-render"),
    localComponent(directory, "browser"),
  ]);
  const [officePython, dsoffice, browserPython, browserExecutable] = await Promise.all([
    selectedFile(config.MINIBOT_OFFICE_PYTHON, office.engine, constants.X_OK),
    selectedFile(config.MINIBOT_DSOFFICE, render.engine, constants.R_OK),
    selectedFile(config.MINIBOT_BROWSER_PYTHON, browser.engine, constants.X_OK),
    engineFile(config.MINIBOT_BROWSER_EXECUTABLE, constants.X_OK),
  ]);
  const node = dsoffice
    ? await componentNode(
        config.MINIBOT_CAPABILITY_NODE ??
          (config.MINIBOT_DSOFFICE === undefined ? render.node : undefined),
      )
    : undefined;
  const origins = workspaceBrowserOrigins(
    config.MINIBOT_BROWSER_ORIGINS?.split(",").map((entry) => entry.trim()) ?? [],
  );
  const actions = config.MINIBOT_BROWSER_ACTIONS;
  const isolated = officeIsolationAvailable();
  const isolationIssue = "Office 需要具备系统隔离的非 root macOS 工作环境";
  const officeIssues: string[] = [];
  const renderIssues: string[] = [];
  const browserIssues: string[] = [];
  if (!isolated) {
    officeIssues.push(isolationIssue);
    renderIssues.push(isolationIssue);
  }
  if (!officePython)
    officeIssues.push(pathIssue("MINIBOT_OFFICE_PYTHON", config.MINIBOT_OFFICE_PYTHON, office));
  if (!dsoffice) renderIssues.push(pathIssue("MINIBOT_DSOFFICE", config.MINIBOT_DSOFFICE, render));
  if (dsoffice && !node) renderIssues.push("缺少可用的 Node，请核对 MINIBOT_CAPABILITY_NODE");
  if (!browserPython)
    browserIssues.push(pathIssue("MINIBOT_BROWSER_PYTHON", config.MINIBOT_BROWSER_PYTHON, browser));
  if (!browserExecutable)
    browserIssues.push(pathIssue("MINIBOT_BROWSER_EXECUTABLE", config.MINIBOT_BROWSER_EXECUTABLE));
  if (!origins) browserIssues.push("MINIBOT_BROWSER_ORIGINS 只接受逗号分隔的精确 HTTPS 站点");
  if (actions !== undefined && actions !== "0" && actions !== "1")
    browserIssues.push("MINIBOT_BROWSER_ACTIONS 只接受 0 或 1");

  const environment: NodeJS.ProcessEnv = {};
  if (isolated && officePython) environment.MINIBOT_OFFICE_PYTHON = officePython;
  if (isolated && dsoffice && node) {
    environment.MINIBOT_DSOFFICE = dsoffice;
    environment.MINIBOT_CAPABILITY_NODE = node;
  }
  if (browserPython && browserExecutable && origins && !browserIssues.length) {
    environment.MINIBOT_BROWSER_PYTHON = browserPython;
    environment.MINIBOT_BROWSER_EXECUTABLE = browserExecutable;
    if (origins.size) environment.MINIBOT_BROWSER_ORIGINS = [...origins].join(",");
    if (actions !== undefined) environment.MINIBOT_BROWSER_ACTIONS = actions;
  }
  const reports = [
    {
      name: "office",
      issues: officeIssues,
      configured: office.enabled || config.MINIBOT_OFFICE_PYTHON !== undefined,
    },
    {
      name: "office-render",
      issues: renderIssues,
      configured:
        render.enabled ||
        config.MINIBOT_DSOFFICE !== undefined ||
        config.MINIBOT_CAPABILITY_NODE !== undefined,
    },
    {
      name: "browser",
      issues: browserIssues,
      configured:
        browser.enabled ||
        [
          config.MINIBOT_BROWSER_PYTHON,
          config.MINIBOT_BROWSER_EXECUTABLE,
          config.MINIBOT_BROWSER_ORIGINS,
          actions,
        ].some((value) => value !== undefined),
    },
  ];
  return {
    environment,
    reports,
    lines: [
      `office：${office.status}。${availability(config.MINIBOT_OFFICE_PYTHON, officeIssues)}。`,
      `office-render：${render.status}。${availability(config.MINIBOT_DSOFFICE, renderIssues)}。`,
      `browser：${browser.status}。${availability(config.MINIBOT_BROWSER_PYTHON, browserIssues, actions === "1" ? "可用，允许交互" : "可用，当前为只读模式")}。`,
    ],
  };
}

/** 返回启用且有效的引擎配置。已选择的引擎不可用时诊断缺项，不输出配置值。 */
export async function componentEnvironment(
  dataDir: string,
  env: NodeJS.ProcessEnv,
): Promise<NodeJS.ProcessEnv> {
  const { environment, reports } = await componentConfiguration(dataDir, env);
  for (const { name, issues, configured } of reports) {
    if (configured && issues.length)
      console.error(`runner: ${name} 当前不可用（${issues.join("，")}）。`);
  }
  return environment;
}

/** 状态只报告路径和配置是否可用，不启动引擎或检查桌面权限。 */
export async function componentStatus(dataDir: string, env: NodeJS.ProcessEnv): Promise<string> {
  const { lines } = await componentConfiguration(dataDir, env);
  const { computerStatus } = await import("./computer-component.ts");
  lines.push(`computer：${await computerStatus(dataDir)}`);
  lines.push(computerSetup);
  return lines.join("\n");
}
