/**
 * 主机子进程、独立工作环境和 systemd 共用同一份引擎配置清单。
 * 只传路径和站点策略，设备授权、第三方 SDK 的环境变量和安装器的选项都留在原进程。
 */
const ENGINE_KEYS = [
  "MINIBOT_OFFICE_PYTHON",
  "MINIBOT_DSOFFICE",
  "MINIBOT_CAPABILITY_NODE",
  "MINIBOT_BROWSER_PYTHON",
  "MINIBOT_BROWSER_EXECUTABLE",
  "MINIBOT_BROWSER_ORIGINS",
  "MINIBOT_BROWSER_ACTIONS",
] as const;

/** 返回显式提供的配置。保留空值，避免把部署者清空的外部路径当成未设置而启用托管组件。 */
export function workspaceEngineEnv(env: NodeJS.ProcessEnv): NodeJS.ProcessEnv {
  const result: NodeJS.ProcessEnv = {};
  for (const key of ENGINE_KEYS) {
    const value = env[key];
    if (value !== undefined) result[key] = value;
  }
  return result;
}
