/**
 * 加机器的命令（PRD D-5）。runner 的可执行文件放在 GitHub 的发布页上，每个平台一个文件，
 * 文件名是 `minibot-runner-<系统>-<架构>`（`linux-x64`、`linux-arm64`、`darwin-arm64`）。
 * 用 npm 装的那条也从发布页装（`minibot.tgz`）：npm 上的包不一定是最新的一版，版本和 server 不同的 runner 会被拒绝。
 * 先下载再安装：npm 12 起默认不让直接从网址安装。
 */

// 最新版本的可执行文件的下载地址前缀。GitHub 会把 `latest/download` 转到最新的一次发布。
const RELEASES = "https://github.com/linghedev/minibot/releases/latest/download";

// 在目标机器上算出它自己的平台名：`uname` 报的 `x86_64`、`aarch64` 换成文件名里用的 `x64`、`arm64`。
const PLATFORM = "$(uname -s | tr A-Z a-z)-$(uname -m | sed 's/x86_64/x64/; s/aarch64/arm64/')";

/** 加机器的两种命令，都已经带上 server 地址和加入密钥。 */
export type AddCommands = {
  /** 下载单个可执行文件 minibot-runner，机器上不用装 Node。 */
  binary: string;
  /** 已经装了 Node 的机器用 npm 装。 */
  npm: string;
};

/**
 * 拼出加机器的命令。
 * @param serverUrl 机器连 server 用的地址，不带结尾的 `/`（设置里的 `serverUrl`）
 * @param joinKey 加入密钥
 */
export function addMachineCommands(serverUrl: string, joinKey: string): AddCommands {
  const args = `  --server ${serverUrl} \\\n  --key ${joinKey} \\\n  --install-service`;
  return {
    // 注册成系统服务要 root 权限；服务以执行 sudo 的那个用户的身份运行，不是 root。
    binary: `curl -fL -o minibot-runner ${RELEASES}/minibot-runner-${PLATFORM}\nchmod +x minibot-runner\nsudo ./minibot-runner \\\n${args}`,
    npm: `curl -fL -o minibot.tgz ${RELEASES}/minibot.tgz\nnpm i -g ./minibot.tgz\nminibot runner \\\n${args}`,
  };
}
