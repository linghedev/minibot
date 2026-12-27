/** 部署者通过独立的 runner 子命令管理本机可选组件。工作环境与任务只读取这里生成的安装状态。 */
import { parseArgs } from "node:util";
import { dataDir } from "#machine/home.ts";
import { installComponent } from "./component-install.ts";
import { componentStatus, computerSetup } from "./component-state.ts";
import {
  absoluteEnginePath,
  componentDirectory,
  ComponentError,
  componentInstallations,
  componentNames,
  discardComponent,
  installationInProgress,
  managedEngine,
  setComponentEnabled,
  type ComponentName,
} from "./component-store.ts";

const help = `用法：
  minibot runner components --help
  minibot runner components status
  minibot runner components doctor <office|computer>
  minibot runner components permissions computer
  minibot runner components install computer [--archive 绝对路径]
  minibot runner components install <office|browser> [--python 绝对路径]
  minibot runner components install office-render [--node 绝对路径] [--npm 绝对路径]
  minibot runner components <enable|disable|remove> <office|office-render|browser|computer>

组件装入 MINIBOT_HOME/components，安装完成后须手动 enable。管理 Office 和 Browser 组件时请使用工作环境账号，变更后重启工作环境。
doctor office 用临时样例检查已启用的读写和渲染引擎。doctor computer 只检查本机组件和权限。permissions computer 显式请求系统授权。
office-render 需要 Node 22.19 或更新版本。--npm 指向 npm-cli.js 或指向该文件的链接。
Office 能力需要具备系统隔离的非 root macOS 工作环境。引擎文件须禁止组和其他用户写入。
browser 需要 Python 3.11 或更新的 Python 3。请设置 MINIBOT_BROWSER_EXECUTABLE 为已安装的 Chromium 或 Chrome 的绝对路径。
默认可访问 HTTP 和 HTTPS，包括本机和内网。可用 MINIBOT_BROWSER_ORIGINS 限定 HTTPS 站点，多个用逗号分隔。设置 MINIBOT_BROWSER_ACTIONS=1 才允许交互。
显式配置的外部引擎路径优先，可独立启用能力。enable、disable 和 remove 只操作本机托管安装。
${computerSetup}`;

function installOptions(name: ComponentName, args: readonly string[]) {
  try {
    const pathOption = { type: "string" } as const;
    const allowed =
      name === "office-render" ? ["node", "npm"] : name === "computer" ? ["archive"] : ["python"];
    const { values, tokens } = parseArgs({
      args: [...args],
      tokens: true,
      options: { node: pathOption, npm: pathOption, python: pathOption, archive: pathOption },
    });
    const seen = new Set<string>();
    for (const token of tokens) {
      if (
        token.kind !== "option" ||
        !allowed.includes(token.name) ||
        seen.has(token.name) ||
        !absoluteEnginePath(token.value)
      )
        throw new Error();
      seen.add(token.name);
    }
    return values;
  } catch {
    throw new ComponentError(
      name === "office-render"
        ? "office-render 只接受 --node 和 --npm，参数必须是绝对路径。"
        : name === "computer"
          ? "computer 只接受 --archive，参数必须是绝对路径。"
          : "此组件只接受 --python，参数必须是绝对路径。",
    );
  }
}

async function changeComponent(
  action: "enable" | "disable" | "remove",
  name: ComponentName,
): Promise<void> {
  if (name === "computer" && action === "enable") {
    const { computerToEnable } = await import("./computer-component.ts");
    await setComponentEnabled(await computerToEnable(dataDir), true);
    console.log(
      "computer 已启用。请在本机终端执行 minibot runner components permissions computer，只给 Minibot Computer Use 开放辅助功能和屏幕录制权限。授权后请用 components doctor computer 自检。",
    );
    return;
  }
  const directory = await componentDirectory(dataDir);
  const inventory = directory && (await componentInstallations(directory, name));
  const installations = inventory?.installations ?? [];
  const ready = installations.filter((item) => item.readyAt !== undefined);
  if (action === "enable") {
    const installation = ready.find((item) => item.enabled) ?? ready[0];
    if (!installation || !(await managedEngine(installation.path, name)))
      throw new ComponentError("缺少可用的托管安装。请用 status 查看组件状态。");
    await setComponentEnabled(installation, true);
    console.log(`${name} 的托管安装已启用。请用 status 核对所需配置，重启工作环境后生效。`);
  } else if (action === "disable") {
    for (const installation of ready) await setComponentEnabled(installation, false);
    console.log(`${name} 的托管安装已停用。${name === "computer" ? "" : "重启工作环境后生效。"}`);
  } else {
    if (installations.some(installationInProgress))
      throw new ComponentError("组件正在安装。请在安装结束后重试。");
    if (directory)
      for (const installation of installations) await discardComponent(directory, installation);
    if (inventory?.damaged)
      throw new ComponentError("有损坏或不安全的安装记录。请检查 MINIBOT_HOME/components。");
    console.log(`${name} 的托管安装已移除。${name === "computer" ? "" : "重启工作环境后生效。"}`);
  }
}

async function installComputerComponent(archive: string | undefined): Promise<number> {
  const abort = new AbortController();
  const cancel = () => abort.abort();
  process.on("SIGINT", cancel);
  process.on("SIGTERM", cancel);
  try {
    const { installComputer } = await import("./computer-component.ts");
    await installComputer(dataDir, archive, abort.signal);
    console.log("computer 已安装。请执行 minibot runner components enable computer 启用。");
    return 0;
  } catch (error) {
    if (!abort.signal.aborted) throw error;
    console.error("computer 安装已取消。");
    return 130;
  } finally {
    process.off("SIGINT", cancel);
    process.off("SIGTERM", cancel);
  }
}

/** 只处理部署者显式调用的组件命令。失败时抛出可以在本机终端显示的错误。 */
export async function runComponents(args: string[]): Promise<number> {
  const [action, component, ...options] = args;
  if (action === undefined || (action === "--help" && args.length === 1)) {
    console.log(help);
    return 0;
  }
  if (action === "status" && args.length === 1) {
    console.log(await componentStatus(dataDir, process.env));
    return 0;
  }
  if (action === "doctor") {
    if ((component !== "office" && component !== "computer") || options.length)
      throw new ComponentError(
        "请用 components doctor office 或 components doctor computer 自检。",
      );
    const { runComponentDoctor } = await import("./component-doctor.ts");
    return runComponentDoctor(component, dataDir, process.env);
  }
  if (action === "permissions") {
    if (component !== "computer" || options.length)
      throw new ComponentError("请用 components permissions computer 请求本机权限。");
    const { runComponentDoctor } = await import("./component-doctor.ts");
    return runComponentDoctor("computer", dataDir, process.env, true);
  }
  const name = componentNames.find((item) => item === component);
  if (!name) throw new ComponentError("请用 components --help 查看命令和支持的组件名称。");
  try {
    if (action === "install") {
      const values = installOptions(name, options);
      if (name === "computer") return await installComputerComponent(values.archive);
      await installComponent(dataDir, name, values);
      console.log(`${name} 已安装。请执行 minibot runner components enable ${name} 启用。`);
      return 0;
    }
    if ((action === "enable" || action === "disable" || action === "remove") && !options.length) {
      await changeComponent(action, name);
      return 0;
    }
    throw new ComponentError("请用 components --help 查看组件命令及参数。");
  } catch (error) {
    if (error instanceof ComponentError) throw error;
    throw new ComponentError("无法修改托管组件。请检查 MINIBOT_HOME/components 的权限和状态。");
  }
}
