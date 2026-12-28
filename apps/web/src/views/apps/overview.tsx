/** 团队应用列表。正式地址和预览地址都由服务端提供，浏览器只在新标签页打开应用。 */
import type { AppsOverview, HostedApp } from "@minibot/protocol/api";
import { type ComponentProps, useState } from "react";
import { Link } from "react-router";
import { StartActions } from "#components/chat/start-actions.tsx";
import { Icon } from "#components/graphics/icon.tsx";
import { EmptyState, Page, PLACEHOLDER_BOT_ID } from "#components/layout/layout.tsx";
import { Badge } from "#components/ui/badge.tsx";
import { Button } from "#components/ui/button.tsx";
import { Card, CardDescription, CardHeader, CardTitle } from "#components/ui/card.tsx";
import { Input } from "#components/ui/input.tsx";
import { usePaths } from "#lib/paths.ts";
import { formatTime } from "#lib/text/format.ts";
import { accessLabels, backendName, dataLocation, filterApps, launchUrl } from "./apps.logic.ts";
import { HostingActions } from "./hosting.tsx";

/** 已有正式版的应用仍可能有新草稿，两个入口不能互相替代。 */
export function AppLinks({ app }: { app: HostedApp }) {
  const url = app.enabled && launchUrl(app.url, window.location.origin);
  const preview = app.canManage && launchUrl(app.previewUrl, window.location.origin);
  return (
    <>
      {preview && (
        <Button className="max-md:h-10" variant="outline" size="sm" asChild>
          <a target="_blank" rel="noopener noreferrer" href={preview}>
            预览草稿
          </a>
        </Button>
      )}
      {url && (
        <Button className="max-md:h-10" variant="outline" size="sm" asChild>
          <a target="_blank" rel="noopener noreferrer" href={url}>
            打开应用
          </a>
        </Button>
      )}
    </>
  );
}

/** 以服务状态为准，停用时仍保留正式版本。 */
export function AppStatus({ app }: { app: HostedApp }) {
  if (!app.enabled) return <Badge>已停用</Badge>;
  if (!app.activeVersion) return <Badge variant="attention">未发布</Badge>;
  return <Badge variant="success">已发布 · v{app.activeVersion}</Badge>;
}

/** 搜索只在本成员可见的应用里进行，管理权限由服务端返回。 */
export function AppsView({
  overview: { apps, settings },
  ...actions
}: {
  overview: AppsOverview;
} & Omit<ComponentProps<typeof HostingActions>, "settings">) {
  const paths = usePaths();
  const [managed, setManaged] = useState(false);
  const [search, setSearch] = useState("");
  const filtered = filterApps(apps, search, managed);
  return (
    <Page title="应用" actions={<HostingActions settings={settings} {...actions} />}>
      {!apps.length ? (
        <EmptyState botId={PLACEHOLDER_BOT_ID} title="还没有应用">
          告诉 Bot 你要解决什么问题，或从一个示例开始。
          <StartActions kind="apps" />
        </EmptyState>
      ) : (
        <>
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div
              role="group"
              aria-label="应用范围"
              className="flex gap-0.5 rounded-full bg-muted p-0.75"
            >
              {[false, true].map((mine) => (
                <button
                  key={String(mine)}
                  type="button"
                  aria-pressed={managed === mine}
                  className="h-7 cursor-pointer rounded-full px-3 text-label-md font-medium text-muted-foreground hover:text-foreground aria-pressed:bg-card aria-pressed:text-foreground aria-pressed:ring-1 aria-pressed:ring-border max-md:h-10"
                  onClick={() => setManaged(mine)}
                >
                  {mine ? "我管理的" : "全部"}
                </button>
              ))}
            </div>
            <Input
              className="sm:w-72"
              type="search"
              aria-label="搜索应用"
              placeholder="搜索应用名称、说明或地址标识"
              value={search}
              onChange={(event) => setSearch(event.target.value)}
            />
          </div>
          {!filtered.length && (
            <p role="status" className="py-12 text-center text-body-sm text-muted-foreground">
              没有符合条件的应用
            </p>
          )}
          <div className="grid grid-cols-1 gap-3 lg:grid-cols-2">
            {filtered.map((app) => (
              <Card key={app.id}>
                <CardHeader>
                  <Icon name="board" className="text-muted-foreground" />
                  <CardTitle className="min-w-0 flex-1 truncate">
                    <Link className="hover:underline" to={paths.app(app.id)}>
                      {app.name}
                    </Link>
                  </CardTitle>
                  <AppStatus app={app} />
                </CardHeader>
                {app.description && (
                  <CardDescription className="line-clamp-2 wrap-anywhere">
                    {app.description}
                  </CardDescription>
                )}
                <p className="mt-auto flex flex-wrap items-center gap-x-3 gap-y-1 text-label-sm text-muted-foreground">
                  <span>{accessLabels[app.access]}</span>
                  <span>{backendName(settings, app.backend)}</span>
                  {app.storageBackend && app.storageBackend !== app.backend && (
                    <span>数据保存在{dataLocation(settings, app.storageBackend)}</span>
                  )}
                  <span>{formatTime(app.updatedAt)} 更新</span>
                </p>
                <div className="flex flex-wrap items-center gap-2">
                  <AppLinks app={app} />
                  <Button className="max-md:h-10" variant="ghost" size="sm" asChild>
                    <Link to={paths.app(app.id)}>
                      {app.canManage ? "管理" : "查看详情"}
                      <Icon name="chevron-right" />
                    </Link>
                  </Button>
                </div>
              </Card>
            ))}
          </div>
        </>
      )}
    </Page>
  );
}
