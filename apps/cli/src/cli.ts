#!/usr/bin/env node
/**
 * 命令行入口：按子命令加载对应的代码。各子命令分开加载，机器上跑 runner 或管理 Pi 包时不会载入 server 的代码。
 */
import pkg from "#package.json" with { type: "json" };

const [cmd, ...rest] = process.argv.slice(2);
if (cmd === "--version" && !rest.length) {
  console.log(pkg.version);
} else if (cmd === "server" && rest.includes("--install-service")) {
  const { installServerService } = await import("@minibot/server/service");
  process.exit(await installServerService(rest));
} else if (cmd === "server") await import("@minibot/server");
else if (cmd === "runner") await import("@minibot/runner");
else if (cmd === "auth") {
  const { runAuth } = await import("@minibot/server/auth");
  await runAuth(rest);
} else if (cmd === "reset-password") {
  const { runResetPassword } = await import("@minibot/server/reset-password");
  process.exit(await runResetPassword(rest));
} else {
  console.error(`用法：
  minibot --version
  minibot server [--install-service [--service-user 用户]]
  minibot runner --server URL [--name 工作环境名] [--install-service [--service-user 用户]]
  minibot runner device --server URL --root 专用目录 [--allow read,disk] [--computer-app 应用标识] [--name 设备名] [--revoke]
  minibot runner components --help
  minibot runner components doctor <office|computer>
  minibot runner components install computer [--archive 绝对路径]
  minibot runner components <enable|disable|remove> computer
  minibot runner components permissions computer
  minibot runner --version
  minibot runner pi list | install <来源> | update [来源] | remove <来源>
  minibot auth login|logout <provider>
  minibot auth check --provider <provider>
  minibot reset-password <邮箱>   谁都登不上网页时，在 server 那台机器上生成一条重置密码的链接
额外工作环境由部署者设置 MINIBOT_WORKSPACE_KEY。个人设备使用一次性配对码，详见 docs/deploy.md。`);
  process.exit(1);
}
