/**
 * 只给提示词评测（`prompt-eval.ts`）用：把 runner 放进 macOS 的 `sandbox-exec` 里跑。
 *
 * Bot 执行的是本机的真命令，而且会自己去找真实的文件。只换主目录拦不住：没有隔离时，评测里的 Bot 改过这台机器上的真实文件。
 * 没有 `sandbox-exec` 的系统上直接报错，不退回成不隔离。
 */
import { existsSync, realpathSync } from "node:fs";
import { homedir } from "node:os";
import { dirname } from "node:path";
import { fileURLToPath } from "node:url";

const SANDBOX = "/usr/bin/sandbox-exec";
const REPO = realpathSync(fileURLToPath(new URL("../../../..", import.meta.url)));

const subpath = (path: string) => `(subpath ${JSON.stringify(path)})`;

/**
 * 在隔离里运行 Node 的完整命令，第一项是程序，其余是它的参数。隔离里的进程和它启动的全部子进程：
 * 只能写 `root`；读不到真实的主目录（仓库的代码、Node 和 `readable` 除外）和任何 `.env`；网络只能连本机的 `port`；
 * 不能结束外面的进程，不能用 `sudo`、`launchctl`、`osascript`。
 * @param options.root 唯一能写的目录，要是真实路径：含符号链接时规则匹配不上，什么都写不了
 * @param options.readable 主目录里另外允许读的目录
 * @throws 这台机器上没有 `sandbox-exec` 时抛错
 */
export function sandboxed(
  options: { root: string; port: number; readable?: string[] },
  nodeArgs: string[],
): string[] {
  if (!existsSync(SANDBOX))
    throw new Error("提示词评测要用 macOS 的 sandbox-exec 隔离，这台机器上没有，不能跑");
  const node = dirname(dirname(realpathSync(process.execPath)));
  const readable = [REPO, node, ...(options.readable ?? [])];
  // 后写的规则盖过先写的。
  const profile = [
    "(version 1)",
    "(allow default)",
    '(deny file-write* (subpath "/"))',
    `(allow file-write* ${subpath(options.root)} (literal "/dev/null") (literal "/dev/tty"))`,
    `(deny file-read* ${subpath(realpathSync(homedir()))})`,
    `(allow file-read* ${readable.map(subpath).join(" ")})`,
    '(deny file-read* (regex #"/\\.env[^/]*$"))',
    `(allow file-read* ${subpath(options.root)})`,
    // 解析路径要能看到上级目录在不在；文件的内容和目录里有什么仍然看不到。
    "(allow file-read-metadata)",
    "(deny network-outbound)",
    `(allow network-outbound (remote ip "localhost:${options.port}"))`,
    "(deny signal)",
    "(allow signal (target same-sandbox))",
    '(deny process-exec (literal "/usr/bin/sudo") (literal "/bin/launchctl") (literal "/usr/bin/osascript"))',
  ].join("\n");
  const supervisor = fileURLToPath(new URL("../../../runner/eval-sandbox.ts", import.meta.url));
  return [process.execPath, supervisor, profile, ...nodeArgs];
}
