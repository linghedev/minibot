/** 只有手动安装命令会运行安装器。包名、版本和软件源固定，每个安装器都在临时的独立环境里运行。 */
import { constants } from "node:fs";
import { mkdtemp, realpath, rm, writeFile } from "node:fs/promises";
import { basename, dirname, join } from "node:path";
import { runProcess } from "#runtime/process.ts";
import {
  componentDirectory,
  ComponentError,
  componentInstallations,
  componentNode,
  discardComponent,
  engineFile,
  installationInProgress,
  managedEngine,
  publishComponent,
  reserveComponent,
  type ComponentName,
} from "./component-store.ts";

const pythonPackages = {
  office: ["python-docx==1.2.0", "openpyxl==3.1.5", "python-pptx==1.0.2"],
  browser: ["browser-use==1.0.12"],
};
const pythonImports = {
  office: "import docx, openpyxl, pptx",
  browser: "from browser_use import Browser, ax",
};
const renderPackage = "@deepseek-ai/libreoffice-kit@0.2.5";

type Installer = (options: {
  path: string;
  scratch: string;
  run: (command: string, args: readonly string[], failure: string) => Promise<string>;
}) => Promise<void>;

async function pythonInstaller(
  name: "office" | "browser",
  explicit: string | undefined,
): Promise<Installer> {
  const candidates =
    explicit !== undefined
      ? [explicit]
      : ["/opt/homebrew/bin/python3", "/usr/local/bin/python3", "/usr/bin/python3"];
  for (const candidate of candidates) {
    const python = await engineFile(candidate, constants.X_OK);
    if (!python) continue;
    return async ({ path, run }) => {
      const version = await run(
        python,
        ["-I", "--version"],
        "无法检查 Python 版本。请核对 --python。",
      );
      const match = /^Python 3\.(\d+)\./.exec(version);
      if (!match) throw new ComponentError("请用 --python 指定 Python 3 的绝对路径。");
      if (name === "browser" && Number(match[1]) < 11)
        throw new ComponentError(
          "browser 需要 Python 3.11 或更新的 Python 3。请用 --python 指定绝对路径。",
        );
      const venv = join(path, "venv");
      await run(
        python,
        ["-I", "-m", "venv", "--copies", venv],
        "无法创建 Python 虚拟环境。请核对 --python 和 venv 支持。",
      );
      const entry = await managedEngine(path, name);
      if (!entry) throw new ComponentError("Python 虚拟环境缺少可用的本地解释器。");
      await run(
        entry,
        [
          "-I",
          "-m",
          "pip",
          "--isolated",
          "--disable-pip-version-check",
          "--no-input",
          "--no-cache-dir",
          "install",
          "--only-binary=:all:",
          "--index-url",
          "https://pypi.org/simple",
          ...pythonPackages[name],
        ],
        "无法安装组件的 Python 包。请核对 Python 版本、平台和 PyPI 连接。",
      );
      await run(
        entry,
        ["-I", "-B", "-c", pythonImports[name]],
        "组件包无法在此 Python 中导入。请用 --python 指定独立安装的 Python。",
      );
    };
  }
  throw new ComponentError("缺少可用的 Python。请用 --python 指定绝对路径。");
}

async function npmCli(node: string, explicit: string | undefined): Promise<string> {
  const candidates =
    explicit !== undefined
      ? [explicit]
      : [join(dirname(node), "npm"), "/opt/homebrew/bin/npm", "/usr/local/bin/npm", "/usr/bin/npm"];
  for (const candidate of candidates) {
    if (!(await engineFile(candidate, constants.R_OK))) continue;
    const entry = await realpath(candidate);
    if (basename(entry) === "npm-cli.js") return entry;
  }
  throw new ComponentError("缺少 npm 的 npm-cli.js。请用 --npm 指定该文件或指向它的绝对路径。");
}

async function renderInstaller(node: string, explicit: string | undefined): Promise<Installer> {
  const npm = await npmCli(node, explicit);
  return async ({ path, scratch, run }) => {
    const version = await run(node, ["--version"], "无法检查 Node 版本。请核对 --node。");
    const match = /^v(\d+)\.(\d+)\.\d+/.exec(version);
    if (!match || Number(match[1]) < 22 || (Number(match[1]) === 22 && Number(match[2]) < 19))
      throw new ComponentError(
        "office-render 需要 Node 22.19 或更新版本。请用 --node 指定绝对路径。",
      );
    // 固定 npm 项目目录，避免 npm 向上查找到其他项目的配置。
    await writeFile(join(path, "package.json"), '{"private":true}\n', { flag: "wx", mode: 0o600 });
    const userConfig = join(scratch, "user.npmrc");
    const globalConfig = join(scratch, "global.npmrc");
    // npm 要求用户和全局配置使用不同的文件，不能同时指向 /dev/null。
    for (const config of [userConfig, globalConfig])
      await writeFile(config, "", { flag: "wx", mode: 0o600 });
    await run(
      node,
      [
        npm,
        `--userconfig=${userConfig}`,
        `--globalconfig=${globalConfig}`,
        "--registry=https://registry.npmjs.org",
        "install",
        "--ignore-scripts",
        "--include=optional",
        "--engine-strict",
        "--save-exact",
        "--no-audit",
        "--no-fund",
        "--no-bin-links",
        "--no-update-notifier",
        renderPackage,
      ],
      "无法安装 Office 渲染器。请核对 Node 版本、平台和 npm registry 连接。",
    );
  };
}

/** 安装失败或取消时清理本次目录，成功时只发布已安装状态。 */
export async function installComponent(
  dataDir: string,
  name: Exclude<ComponentName, "computer">,
  options: { python?: string | undefined; node?: string | undefined; npm?: string | undefined },
  stop?: AbortSignal,
): Promise<void> {
  stop?.throwIfAborted();
  const directory = await componentDirectory(dataDir, true);
  if (!directory) throw new ComponentError("无法创建托管组件目录。");
  const inventory = await componentInstallations(directory, name);
  if (inventory.installations.some((item) => item.readyAt !== undefined))
    throw new ComponentError("组件已安装。如需重装，请先执行 remove。");
  if (inventory.installations.some(installationInProgress))
    throw new ComponentError("组件正在安装。请在安装结束后重试。");

  const node = name === "office-render" ? await componentNode(options.node) : undefined;
  if (name === "office-render" && !node)
    throw new ComponentError("缺少可用的 Node。请用 --node 指定绝对路径。");
  const install =
    name === "office-render" && node
      ? await renderInstaller(node, options.npm)
      : await pythonInstaller(name === "browser" ? "browser" : "office", options.python);

  const abort = new AbortController();
  const cancel = () => abort.abort();
  const signal = stop ? AbortSignal.any([stop, abort.signal]) : abort.signal;
  signal.throwIfAborted();
  process.on("SIGINT", cancel);
  process.on("SIGTERM", cancel);
  try {
    const installation = await reserveComponent(directory, name, node);
    try {
      const scratch = await mkdtemp(join(installation.path, ".install-"));
      const env = {
        HOME: scratch,
        TMPDIR: scratch,
        PATH: "/usr/bin:/bin",
        LANG: "C",
        PIP_CONFIG_FILE: "/dev/null",
        ...(name === "browser" && {
          ANONYMIZED_TELEMETRY: "false",
          PYTHON_DOTENV_DISABLED: "1",
        }),
      };
      const run = async (command: string, args: readonly string[], failure: string) => {
        try {
          return await runProcess({
            command,
            args,
            cwd: installation.path,
            env,
            timeoutMs: 10 * 60 * 1000,
            maxBytes: 512 * 1024,
            signal,
          });
        } catch {
          throw new ComponentError(signal.aborted ? "组件安装已取消。" : failure);
        }
      };
      await install({ path: installation.path, scratch, run });
      await rm(scratch, { recursive: true, force: true });
      if (!(await managedEngine(installation.path, name)))
        throw new ComponentError("安装后缺少可用的引擎入口。");
      const { installations } = await componentInstallations(directory, name);
      if (installations.some((item) => item.readyAt !== undefined))
        throw new ComponentError("另一个组件安装已完成。请用 status 查看。");
      if (signal.aborted) throw new ComponentError("组件安装已取消。");
      await publishComponent(installation);
    } catch (error) {
      await discardComponent(directory, installation);
      throw error;
    }
  } finally {
    process.off("SIGINT", cancel);
    process.off("SIGTERM", cancel);
  }
}
