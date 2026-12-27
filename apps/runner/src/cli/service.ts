/**
 * `--install-service`：把这个 runner 注册成 systemd 服务 `minibot-runner`（PRD D-5、D-6）。
 * 这里只给出 runner 的设置，生成 unit 文件和调用 `systemctl` 在 `@minibot/service` 里。
 *
 * - 可执行文件先拷到 `/usr/local/bin/minibot-runner` 再注册：下载的位置（主目录、`/tmp`）可能被清理，
 *   开了 SELinux 的系统也不允许 systemd 执行主目录里的文件。用 `minibot runner` 安装时不拷，直接用当前的 Node 和入口文件。
 * - 工作环境密钥只写进 root 可读的环境变量文件。服务启动时也可直接使用数据目录中已有的机器凭证。
 * - 被 server 拒绝后不再重启（`REJECTED_EXIT_CODE`），要等人改好设置后 `systemctl restart minibot-runner`。
 * - 停止或重启时结束本服务的所有进程，避免留下仍在操作工作区的子进程。
 */
import { resolve } from "node:path";
import {
  type ServiceSpec,
  installService,
  serviceUser,
  workspaceEngineEnv,
} from "@minibot/service";
import { isExecutable, runnerArgs, runnerCommand } from "./launch.ts";

const INSTALLED = "/usr/local/bin/minibot-runner";

/**
 * runner 被 server 拒绝（加入密钥、机器凭证或协议版本不对、这台机器已经被移除）、或者既没有机器凭证也没有加入密钥时的退出码。
 * 重启也连不上，所以服务遇到它不再重启，要等人按 runner 打印的说明改好。取 sysexits 里表示配置有误的 78。
 */
export const REJECTED_EXIT_CODE = 78;

// 安装时由命令行和环境决定的内容。
type RunnerServiceInput = {
  serverUrl: string;
  workspaceKey?: string | undefined;
  /** 用户在命令行里指定的机器名。没指定时不写进启动命令，runner 每次启动取当时的主机名。 */
  name?: string | undefined;
  user: string;
  /** 环境变量 `MINIBOT_HOME` 的值，没设时服务用运行用户的 `~/.minibot`。 */
  home?: string | undefined;
  /** 只在安装时筛选显式配置，托管组件在服务启动时按运行账号查找。 */
  env?: NodeJS.ProcessEnv;
  /** 当前进程是可执行文件时是它的路径，否则是 `undefined`。 */
  executable?: string | undefined;
  /** 用 Node 运行时再启动一个 runner 的命令（`runnerCommand()`）。 */
  command: string[];
  /** 这次安装的完整命令。 */
  rerun: string[];
};

/** 生成 runner 的服务设置。 */
export function runnerServiceSpec(input: RunnerServiceInput): ServiceSpec {
  const program = input.executable ? [INSTALLED] : input.command;
  return {
    name: "minibot-runner",
    description: "minibot runner",
    exec: [...program, "--server", input.serverUrl, ...(input.name ? ["--name", input.name] : [])],
    user: input.user,
    keepChildren: false,
    noRestartExitCodes: [REJECTED_EXIT_CODE],
    env: {
      ...workspaceEngineEnv(input.env ?? {}),
      MINIBOT_WORKSPACE_KEY: input.workspaceKey,
      MINIBOT_HOME: input.home ? resolve(input.home) : undefined,
    },
    // 只有新环境和旧版本的首次确认需要密钥。身份由实际运行服务的账号检查。
    required: {},
    ...(input.executable ? { binary: { from: input.executable, to: INSTALLED } } : {}),
    rerun: input.rerun,
  };
}

/**
 * 把当前这个 runner 注册成服务并启动。过程和结果打印到终端。
 * @param options.user 命令行 `--service-user` 的值
 * @returns 进程的退出码，见 `installService`
 */
export function installRunnerService(options: {
  serverUrl: string;
  workspaceKey?: string | undefined;
  name?: string | undefined;
  user?: string | undefined;
}): Promise<number> {
  const spec = runnerServiceSpec({
    serverUrl: options.serverUrl,
    workspaceKey: options.workspaceKey,
    name: options.name,
    user: serviceUser(options.user),
    home: process.env.MINIBOT_HOME,
    env: process.env,
    executable: isExecutable() ? process.execPath : undefined,
    command: runnerCommand(),
    rerun: [...runnerCommand(), ...runnerArgs()],
  });
  return installService(spec);
}
