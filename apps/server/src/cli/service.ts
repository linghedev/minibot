/**
 * `minibot server --install-service`：把 server 注册成 systemd 服务 `minibot-server`（PRD D-1）。
 * 这里只给出 server 的设置，生成 unit 文件和调用 `systemctl` 在 `@minibot/service` 里。
 *
 * - 启动命令是当前的 Node 加当前的入口文件，升级 npm 包后重启服务就用上新版本。
 * - `DATABASE_URL` 等环境变量在安装时从当前环境抄进环境变量文件。模型的 API key 这类 pi 认的环境变量不会自动抄，
 *   要用的话手动加进那个文件，或者用 `minibot auth login` 把凭证存到数据目录。
 * - 停止或重启服务时结束它启动的全部进程：主机 runner 是 server 的子进程，server 被强行结束时不能留下它，
 *   否则重启后会有两个主机 Runner。
 */
import { resolve } from "node:path";
import { parseArgs } from "node:util";
import {
  type ServiceSpec,
  installService,
  serviceUser,
  workspaceEngineEnv,
} from "@minibot/service";

/**
 * 生成 server 的服务设置。
 * @param command 启动 server 的命令，不含参数
 * @param env 安装时的环境变量
 * @param rerun 这次安装的完整命令
 */
export function serverServiceSpec(
  command: string[],
  user: string,
  env: NodeJS.ProcessEnv,
  rerun: string[],
): ServiceSpec {
  return {
    name: "minibot-server",
    description: "minibot server",
    exec: command,
    user,
    // 数据库在同一台机器上时等它先启动。各发行版的 unit 名不一样，没列到的靠失败后自动重启。
    after: ["postgresql.service"],
    keepChildren: false,
    env: {
      ...workspaceEngineEnv(env),
      DATABASE_URL: env.DATABASE_URL,
      PORT: env.PORT,
      MINIBOT_HOME: env.MINIBOT_HOME ? resolve(env.MINIBOT_HOME) : undefined,
      MINIBOT_JOIN_KEY: env.MINIBOT_JOIN_KEY,
      MINIBOT_WORKSPACE_KEY: env.MINIBOT_WORKSPACE_KEY,
      MINIBOT_URL: env.MINIBOT_URL,
      MINIBOT_APPS_DOMAIN: env.MINIBOT_APPS_DOMAIN,
      MINIBOT_APPS_GATEWAY: env.MINIBOT_APPS_GATEWAY,
      MINIBOT_APPS_TOKEN: env.MINIBOT_APPS_TOKEN,
      HOST: env.HOST,
    },
    required: {
      DATABASE_URL:
        "缺少 DATABASE_URL。请先导出该变量，再执行 sudo --preserve-env=DATABASE_URL minibot server --install-service",
    },
    rerun,
  };
}

/**
 * 把 server 注册成服务并启动。过程和结果打印到终端。
 * @param args `minibot server` 后面的参数，认 `--install-service` 和 `--service-user 用户名`
 * @returns 进程的退出码，见 `installService`
 * @throws 有不认识的参数
 */
export function installServerService(args: string[]): Promise<number> {
  const { values } = parseArgs({
    args,
    options: {
      "install-service": { type: "boolean" },
      "service-user": { type: "string" },
    },
  });
  // Node 运行入口文件时，argv[1] 一定是这个文件的路径。
  const command = [process.execPath, process.argv[1]!, "server"];
  const user = serviceUser(values["service-user"]);
  return installService(serverServiceSpec(command, user, process.env, [...command, ...args]));
}
