/**
 * 业务数据不进入目录响应。只有创建者看到草稿、操作日志和授权名单；
 * 预览总是从已登录的主站打开，应用专用域名只指向正式版本。
 */
import type { AppPermissions, HostedApp } from "@minibot/protocol/api";
import type { AppRow, listLogs, listReleases } from "./apps.repository.ts";

/** 只向应用提供可辨认的成员信息，邮箱和登录凭证保留在主站。 */
export type AppActor = { id: string; name: string };

/** 默认只授权应用自己的存储，预览和匿名访问不能获得额外的平台能力。 */
export const noPermissions = (): AppPermissions => ({
  ai: false,
  notify: false,
  bots: [],
  origins: [],
});

/** 已被移除的所有者不能让应用遗留的授权继续生效。 */
export function mayOpen(
  row: Pick<AppRow, "ownerId" | "enabled" | "activeVersion" | "access" | "memberIds">,
  actor: AppActor | undefined,
) {
  if (!row.ownerId || !row.enabled || !row.activeVersion) return false;
  if (row.access === "public") return true;
  if (!actor) return false;
  return (
    actor.id === row.ownerId ||
    row.access === "team" ||
    (row.access === "members" && row.memberIds.includes(actor.id))
  );
}

/** 同时给网页和 Bot 使用。主站路径默认相对，Bot 消息需要绝对链接时由工具补齐站点地址。 */
export function presentApp(
  row: AppRow,
  owner: boolean,
  domain: string | undefined,
  versions: Awaited<ReturnType<typeof listReleases>>,
  logs: Awaited<ReturnType<typeof listLogs>>,
): HostedApp {
  const {
    id,
    name,
    description,
    slug,
    access,
    backend,
    enabled,
    activeVersion,
    previewVersion,
    botId,
  } = row;
  const path = "/api/apps/" + id;
  return {
    id,
    name,
    slug,
    description,
    backend: row.runtimeBackend ?? backend,
    ...(row.runtimeBackend && { storageBackend: backend }),
    access,
    enabled,
    canManage: owner,
    ...(botId && { botId }),
    ...(activeVersion !== null && { activeVersion }),
    ...(activeVersion &&
      enabled && { url: domain ? "https://" + slug + "." + domain + "/" : path + "/open" }),
    ...(owner && previewVersion !== null && { previewVersion, previewUrl: path + "/preview" }),
    createdAt: row.createdAt.getTime(),
    updatedAt: row.updatedAt.getTime(),
    memberIds: owner ? row.memberIds : [],
    permissions: owner ? row.permissions : noPermissions(),
    versions: versions.map(({ version, summary, tools, createdAt, publishedAt }) => ({
      version,
      summary: owner ? summary : "",
      tools,
      createdAt: createdAt.getTime(),
      ...(publishedAt && { publishedAt: publishedAt.getTime() }),
    })),
    logs: logs.map(({ message, at }) => ({ message, at: at.getTime() })),
  };
}
