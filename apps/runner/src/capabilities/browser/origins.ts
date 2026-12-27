/** 浏览器导航和新建标签页使用同一组站点规则。 */
import { webUrlSchema } from "@minibot/protocol";

/** 保留查询和片段。只有工作环境可以传入空集合，设备必须指定登录资料对应的站点。 */
export function allowedBrowserUrl(raw: string, origins: ReadonlySet<string>): URL | undefined {
  if (!webUrlSchema.safeParse(raw).success) return;
  const url = new URL(raw);
  if (!origins.size || origins.has(url.origin)) return url;
}
