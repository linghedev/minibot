/** 应用卡片和修改请求按当前成员的目录显示，工作区只在成员选择或收到自己的新草稿时打开。 */
import type { AppSelection, AppTarget, HostedApp, Message } from "@minibot/protocol/api";
import { createContext, useContext } from "react";
import { Link } from "react-router";
import { Icon } from "#components/graphics/icon.tsx";
import { PinApp } from "#components/layout/app-pins.tsx";
import { Button } from "#components/ui/button.tsx";
import { useWorkspaceOpen } from "#components/workspace/entry.tsx";
import { usePaths } from "#lib/paths.ts";
import type { FrameProps } from "./app-frame.tsx";

/** 成员权限变动时整份替换。目录请求失败时不复用失效的结果。 */
export type ChatApps = {
  items: ReadonlyMap<string, HostedApp> | undefined;
  error: string | undefined;
  retry: () => void;
  Frame: import("react").ComponentType<FrameProps>;
};
type Context = {
  catalog: ChatApps | undefined;
  last: ReadonlyMap<string, string>;
  sending: boolean;
  change: (app: HostedApp, message: Message, selection?: AppSelection) => boolean;
};
const Apps = createContext<Context | null>(null);

/** 每条对话提供当前目录、最新交付和准备修改请求的方法。 */
export const AppCards = Apps.Provider;

/** 对话只持久化引用，卡片始终按当前访问范围显示最新可用入口。 */
export function AppCard({ id, message }: { id: string; message: Message }) {
  const paths = usePaths();
  const ctx = useContext(Apps);
  const open = useWorkspaceOpen();
  const catalog = ctx?.catalog;
  const app = catalog?.items?.get(id);
  if (catalog?.error)
    return (
      <div className="flex flex-wrap items-center gap-2 text-body-sm text-destructive" role="alert">
        {catalog.error}
        <Button size="sm" variant="outline" onClick={catalog.retry}>
          重试
        </Button>
      </div>
    );
  if (!app || !ctx || !open)
    return (
      <span className="text-body-sm text-muted-foreground">
        {catalog && !catalog.items ? "正在读取应用" : "应用已删除或暂时无权访问"}
      </span>
    );
  const preview = app.canManage && !!app.previewVersion;
  const live = app.enabled && !!app.activeVersion;
  if (ctx.last.get(id) !== message.id)
    return (
      <Button
        size="sm"
        variant="ghost"
        className="max-w-full max-md:h-10"
        onClick={() => open({ kind: "app", id, preview })}
      >
        <Icon name="board" />
        <span className="truncate">{app.name}</span>
        <Icon name="chevron-right" />
      </Button>
    );
  const latest = app.versions.find(
    (item) => item.version === (preview ? app.previewVersion : app.activeVersion),
  );
  const summary = app.description || latest?.summary;
  return (
    <div className="flex w-full max-w-md flex-col gap-3 rounded-lg border bg-card p-4">
      <div className="flex min-w-0 items-center gap-3">
        <span className="flex size-9 shrink-0 items-center justify-center rounded-md bg-brand-container text-brand">
          <Icon name="board" />
        </span>
        <div className="min-w-0 flex-1">
          <Link
            to={paths.app(id)}
            className="block truncate text-label-lg font-medium hover:underline"
          >
            {app.name}
          </Link>
          <p className="text-label-sm text-muted-foreground">
            {preview
              ? live
                ? "有新草稿 · 仅你可试用"
                : "草稿 · 仅你可试用"
              : live
                ? "已发布"
                : "已停用"}
          </p>
        </div>
      </div>
      {summary && (
        <p className="line-clamp-2 text-body-sm wrap-anywhere text-muted-foreground">{summary}</p>
      )}
      <div className="flex flex-wrap items-center gap-2">
        {preview && (
          <Button
            size="sm"
            className="max-md:h-10"
            onClick={() => open({ kind: "app", id, preview: true })}
          >
            试用草稿
          </Button>
        )}
        {live && (
          <Button
            size="sm"
            className="max-md:h-10"
            variant={preview ? "outline" : "default"}
            onClick={() => open({ kind: "app", id, preview: false })}
          >
            打开应用
          </Button>
        )}
        {live && <PinApp app={app} />}
        {app.canManage && (
          <Button
            size="sm"
            variant="ghost"
            className="max-md:h-10"
            disabled={ctx.sending}
            onClick={() => ctx.change(app, message)}
          >
            继续修改
          </Button>
        )}
      </div>
    </div>
  );
}

/** 以成员端实际可见的名称显示消息目标，隐藏项目标识和元素路径。 */
export function AppReference({ target }: { target: AppTarget }) {
  const items = useContext(Apps)?.catalog?.items;
  if (target === "new")
    return (
      <span className="flex items-center gap-1.5 text-label-sm text-muted-foreground">
        <Icon name="board" />
        创建应用
      </span>
    );
  const app = items?.get(target.id);
  return (
    <span className="flex max-w-full items-center gap-1.5 text-label-sm text-muted-foreground">
      <Icon name="board" />
      <span className="truncate">
        {app?.name ?? "应用"}
        {app && target.selection && " · " + target.selection.label}
      </span>
    </span>
  );
}
