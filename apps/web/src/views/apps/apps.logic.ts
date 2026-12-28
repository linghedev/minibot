/** 列表和详情共用的状态判断。切换版本只修改正在提供服务的代码，保留应用数据。 */
import type { AppHosting, HostedApp } from "@minibot/protocol/api";

/** 访问范围由当前成员身份决定，只有管理者能看到具体名单。 */
export const accessLabels: Record<HostedApp["access"], string> = {
  private: "仅自己",
  team: "团队成员",
  members: "指定成员",
  public: "所有人",
};

/** 直接打开详情或环境已经下线时仍显示应用实际使用的标识。 */
export function backendName(settings: AppHosting | undefined, id: string) {
  const known = settings?.backends.find((backend) => backend.id === id);
  if (known) return known.name;
  if (id === "local") return "本地运行";
  return id === "cloudflare" ? "Cloudflare" : id;
}

/** 在分开选择执行和存储时标明数据库和文件实际保留的位置。 */
export function dataLocation(settings: AppHosting | undefined, id: string) {
  if (id === "local") return "团队服务器";
  if (id === "cloudflare") return "Turso Cloud 和 R2";
  return backendName(settings, id);
}

/** 未发布过的草稿不能当作历史正式版回退。 */
export function versionAction(
  app: Pick<HostedApp, "canManage" | "activeVersion" | "previewVersion">,
  item: Pick<HostedApp["versions"][number], "version" | "publishedAt">,
) {
  if (!app.canManage || item.version === app.activeVersion) return;
  if (item.publishedAt !== undefined) return "rollback";
  if (item.version === app.previewVersion) return "publish";
}

/** 所有链接都由服务端给出；限制为站内绝对路径或 HTTP(S) 地址，避免在主站上下文执行其他协议。 */
export function launchUrl(value: string | undefined, base: string): string | undefined {
  if (!value || !(value.startsWith("/") || /^https?:\/\//i.test(value))) return;
  const url = URL.parse(value, base);
  if (!url || url.username || url.password || !["https:", "http:"].includes(url.protocol)) return;
  if (value.startsWith("/") && url.origin !== new URL(base).origin) return;
  return url.href;
}

/** 筛选和搜索同时生效，保留服务端按最近修改排列的顺序。 */
export function filterApps(apps: HostedApp[], search: string, managed: boolean) {
  const needle = search.trim().toLowerCase();
  return apps.filter(
    (app) =>
      (!managed || app.canManage) &&
      [app.name, app.description, app.slug].some((value) => value.toLowerCase().includes(needle)),
  );
}
