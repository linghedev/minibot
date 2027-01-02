/**
 * 主机 runner 的启动参数和环境变量（PRD D-8、M-2）。`main.ts` 用同一个 Node、同一个入口文件把它起成子进程，
 * 子进程只继承目录、语言和部署者显式指定的引擎配置。Bot 的命令会继承它们，所以 Server 的密钥和数据库地址不能传过去。
 */
import { workspaceEngineEnv } from "@minibot/service";

const RUNNER_ENV = new Set([
  "PATH",
  "HOME",
  "USERPROFILE",
  "SYSTEMROOT",
  "WINDIR",
  "TMPDIR",
  "TMP",
  "TEMP",
  "LANG",
  "LANGUAGE",
  "LC_ALL",
  "LC_ADDRESS",
  "LC_COLLATE",
  "LC_CTYPE",
  "LC_IDENTIFICATION",
  "LC_MEASUREMENT",
  "LC_MESSAGES",
  "LC_MONETARY",
  "LC_NAME",
  "LC_NUMERIC",
  "LC_PAPER",
  "LC_TELEPHONE",
  "LC_TIME",
  "TZ",
  "MINIBOT_HOME",
]);

/**
 * 主机 Runner 只继承诊断和堆上限参数。Node 的预加载、环境文件和调试端口由 Server 自己使用。
 * @param execArgv server 进程的 `process.execArgv`
 */
export function hostRunnerExecArgv(execArgv: readonly string[]): string[] {
  return execArgv.filter(
    (arg) => arg === "--enable-source-maps" || /^--max-old-space-size=\d+$/.test(arg),
  );
}

/**
 * 从 server 环境中选出主机 Runner 需要的变量。主机加入密钥由启动方另传。
 * @param env server 进程的环境变量
 * @param credentials 被 pi 当成模型凭证的变量名，来自 `core/llm/llm.ts` 的 `credentialEnvNames`
 * @returns 一份新的对象，不改 `env`
 */
export function hostRunnerEnv(
  env: NodeJS.ProcessEnv,
  credentials: Iterable<string>,
): NodeJS.ProcessEnv {
  const hidden = new Set(Array.from(credentials, (name) => name.toUpperCase()));
  const engines = workspaceEngineEnv(env);
  return Object.fromEntries(
    Object.entries(env).filter(([name]) => {
      const key = name.toUpperCase();
      return !hidden.has(key) && (RUNNER_ENV.has(key) || Object.hasOwn(engines, name));
    }),
  );
}
