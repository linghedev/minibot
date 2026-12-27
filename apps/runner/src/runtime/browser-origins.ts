/** 工作环境浏览器可额外限定 HTTPS 站点。未配置时不启动站点代理，使用 Chromium 自己的网络设置。 */

/** 空集合表示不限制站点。显式配置但有无效项时返回 undefined，避免拼写错误使配置失效。 */
export function workspaceBrowserOrigins(
  values: readonly string[],
): ReadonlySet<string> | undefined {
  const origins = new Set<string>();
  for (const value of values) {
    const url = URL.parse(value);
    if (
      url?.protocol !== "https:" ||
      url.origin !== value ||
      url.port === "0" ||
      value.includes("*")
    )
      return;
    origins.add(value);
  }
  return origins;
}
