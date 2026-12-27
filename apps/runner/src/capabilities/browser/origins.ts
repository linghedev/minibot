/** 浏览器工具和出站代理共用同一组 HTTPS origin。域名按浏览器使用的规范形式比较。 */
/** 解析模型提交的 HTTPS 网址。只接受配置中逐项列出的 origin，保留合法的查询和片段。 */
export function allowedBrowserUrl(raw: string, origins: ReadonlySet<string>): URL | undefined {
  if (!/^https:\/\/[^/@?#]+(?:[/?#]|$)/iu.test(raw) || /[\s\\\p{Cc}]/u.test(raw)) return;
  const url = URL.parse(raw);
  if (url && !url.username && !url.password && origins.has(url.origin)) return url;
}
