/** 应用列表以使用为主，第一条需求直接交给 Bot，配置和历史留在详情页。 */
import type { AppsOverview, HostedApp } from "@minibot/protocol/api";
import { type ComponentProps, useState } from "react";
import { Link } from "react-router";
import { AppPrompt } from "./prompt.tsx";
import { Icon } from "#components/graphics/icon.tsx";
import { PinApp } from "#components/layout/app-pins.tsx";
import { Page } from "#components/layout/layout.tsx";
import { Badge } from "#components/ui/badge.tsx";
import { Button } from "#components/ui/button.tsx";
import { Input } from "#components/ui/input.tsx";
import { usePaths } from "#lib/paths.ts";
import { formatTime } from "#lib/text/format.ts";
import { accessLabels, filterApps, launchUrl } from "./apps.logic.ts";
import { HostingActions } from "./hosting.tsx";

/** 已有正式版的应用仍可能有新草稿，两个入口不能互相替代。 */
export function AppLinks({ app }: { app: HostedApp }) {
  const paths = usePaths();
  const url = app.enabled && app.activeVersion;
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
        <>
          <PinApp app={app} />
          <Button className="max-md:h-10" variant="outline" size="sm" asChild>
            <Link to={paths.runApp(app.id)}>打开应用</Link>
          </Button>
        </>
      )}
    </>
  );
}

/** 以服务状态为准，停用时仍保留正式版本。 */
export function AppStatus({ app }: { app: HostedApp }) {
  if (!app.enabled) return <Badge>已停用</Badge>;
  if (!app.activeVersion) return <Badge>草稿</Badge>;
  return app.canManage && app.previewVersion ? (
    <Badge variant="attention">有新草稿</Badge>
  ) : (
    <Badge variant="success">已发布</Badge>
  );
}

/** 搜索只在本成员可见的应用里进行，管理权限由服务端返回。 */
export function AppsView({
  overview: { apps, settings },
  onAsk,
  onConfigure,
}: {
  overview: AppsOverview;
  onAsk: ComponentProps<typeof AppPrompt>["onAsk"];
} & Omit<ComponentProps<typeof HostingActions>, "settings">) {
  const paths = usePaths();
  const [managed, setManaged] = useState(false);
  const [search, setSearch] = useState("");
  const filtered = filterApps(apps, search, managed);
  return (
    <Page title="应用" actions={<HostingActions settings={settings} onConfigure={onConfigure} />}>
      <AppPrompt onAsk={onAsk} empty={!apps.length} />
      {!!apps.length && (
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
          <ul className="divide-y border-y">
            {filtered.map((app) => (
              <li key={app.id} className="flex flex-wrap items-center gap-x-4 gap-y-3 py-4">
                <div className="min-w-0 basis-full sm:flex-1">
                  <div className="flex items-center gap-2">
                    <Link
                      to={
                        app.enabled && app.activeVersion ? paths.runApp(app.id) : paths.app(app.id)
                      }
                      className="truncate text-title hover:underline"
                    >
                      {app.name}
                    </Link>
                    <AppStatus app={app} />
                  </div>
                  {app.description && (
                    <p className="mt-1 line-clamp-2 text-body-sm text-muted-foreground wrap-anywhere">
                      {app.description}
                    </p>
                  )}
                  <p className="mt-1 flex flex-wrap gap-x-3 text-label-sm text-muted-foreground">
                    <span>{app.activeVersion ? accessLabels[app.access] : "仅自己"}</span>
                    <span>{formatTime(app.updatedAt)} 更新</span>
                  </p>
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  <AppLinks app={app} />
                  <Button className="max-md:h-10" variant="ghost" size="sm" asChild>
                    <Link to={paths.app(app.id)}>
                      {app.canManage ? "设置" : "详情"}
                      <Icon name="chevron-right" />
                    </Link>
                  </Button>
                </div>
              </li>
            ))}
          </ul>
        </>
      )}
    </Page>
  );
}
