/**
 * 把 `settings` 表的那一行转成接口里的 `Settings`。读设置、改设置、更换加入密钥的响应都用它。
 */
import type { Settings } from "@minibot/protocol/api";
import type { SettingsRow } from "./settings.repository.ts";

/**
 * 把设置的那一行转成接口里的 `Settings`。还没选默认模型时没有 `defaultModel`；加入密钥不来自环境变量时没有 `joinKeyFromEnv`。
 * @param extra 行里没有的：`joinKeyFromEnv` 只说明旧密钥是否来自环境变量，
 *   `serverUrl` 是机器连 server 用的地址
 */
export function presentSettings(
  row: SettingsRow,
  extra: { joinKeyFromEnv: boolean; serverUrl: string },
): Settings {
  return {
    ...(row.defaultModel !== null && { defaultModel: row.defaultModel }),
    ...(row.webTools && {
      web: {
        revision: row.webTools.revision,
        search: row.webTools.search,
        fetch: row.webTools.fetch,
        providers: row.webTools.providers.map(({ id, name, kind, baseUrl }) => ({
          id,
          name,
          kind,
          baseUrl,
        })),
      },
    }),
    timezone: row.defaultTimezone,
    serverUrl: extra.serverUrl,
    ...(extra.joinKeyFromEnv && { joinKeyFromEnv: true as const }),
  };
}
