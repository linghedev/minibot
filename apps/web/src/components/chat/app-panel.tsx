/**
 * 应用与交付它的对话共用一个输入框。面板按当前成员的目录取可见内容，
 * 只有刚交付给本人的草稿会在宽屏自动展开，正式应用由成员主动打开。
 */
import {
  messageReference,
  type AppSelection,
  type AppTarget,
  type HostedApp,
  type Message,
} from "@minibot/protocol/api";
import {
  createContext,
  type ReactNode,
  useContext,
  useLayoutEffect,
  useRef,
  useState,
} from "react";
import { Link } from "react-router";
import { Icon } from "#components/graphics/icon.tsx";
import { Button } from "#components/ui/button.tsx";
import { Sheet, SheetContent } from "#components/ui/sheet.tsx";
import type { Draft } from "#lib/chats/draft.ts";
import { usePaths } from "#lib/paths.ts";
import type { FrameProps } from "./app-frame.tsx";
import { ChatCovered } from "./chat-pane.tsx";

/** 成员权限变动时整份替换。目录请求失败时不复用失效的结果。 */
export type ChatApps = {
  items: ReadonlyMap<string, HostedApp> | undefined;
  error: string | undefined;
  retry: () => void;
  Frame: import("react").ComponentType<FrameProps>;
};
type Focus = { id: string; message: Message; preview: boolean };
type Context = {
  catalog: ChatApps | undefined;
  last: ReadonlyMap<string, string>;
  open: (focus: Focus) => void;
  change: (app: HostedApp, message: Message, selection?: AppSelection) => boolean;
};
const Apps = createContext<Context | null>(null);

/** 对话只持久化引用，卡片始终按当前访问范围显示最新可用入口。 */
export function AppCard({ id, message }: { id: string; message: Message }) {
  const paths = usePaths();
  const ctx = useContext(Apps);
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
  if (!app || !ctx)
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
        onClick={() => ctx.open({ id, message, preview })}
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
            onClick={() => ctx.open({ id, message, preview: true })}
          >
            试用草稿
          </Button>
        )}
        {live && (
          <Button
            size="sm"
            className="max-md:h-10"
            variant={preview ? "outline" : "default"}
            onClick={() => ctx.open({ id, message, preview: false })}
          >
            打开应用
          </Button>
        )}
        {app.canManage && (
          <Button
            size="sm"
            variant="ghost"
            className="max-md:h-10"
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

function lastDelivery(messages: readonly Message[], meId: string) {
  for (let i = messages.length - 1; i >= 0; i--) {
    const message = messages[i]!;
    const part = message.parts.findLast((p) => p.kind === "app" && p.memberId === meId);
    if (part?.kind === "app")
      return {
        key: message.id + ":" + part.appId,
        id: part.appId,
        message,
        preview: !!part.autoPreview,
      };
  }
}

/** 窄屏用抽屉，选定元素后回到原输入框。宽屏按对话实际宽度分栏，保留未发送的草稿和滚动位置。 */
export function AppPanel({
  children,
  messages,
  meId,
  draft,
  catalog,
  group = false,
}: {
  children: ReactNode;
  messages: readonly Message[];
  meId: string;
  draft: Draft;
  catalog: ChatApps | undefined;
  group?: boolean;
}) {
  const paths = usePaths();
  const host = useRef<HTMLDivElement>(null);
  const [wide, setWide] = useState(false);
  const covered = useContext(ChatCovered);
  useLayoutEffect(() => {
    const observer = new ResizeObserver(([entry]) => {
      if (entry) setWide(entry.contentRect.width >= 840);
    });
    observer.observe(host.current!);
    return () => observer.disconnect();
  }, []);
  const newest = lastDelivery(messages, meId);
  const last = new Map<string, string>();
  for (const message of messages) {
    for (const part of message.parts) if (part.kind === "app") last.set(part.appId, message.id);
  }
  const [choice, setChoice] = useState<{ seen: string | undefined; focus?: Focus }>(() => ({
    seen: newest?.key,
  }));
  const candidate =
    wide &&
    newest?.preview &&
    newest.key !== choice.seen &&
    catalog?.items?.get(newest.id)?.previewVersion
      ? newest
      : choice.focus;
  const app = candidate && catalog?.items?.get(candidate.id);
  const version = candidate?.preview
    ? app?.previewVersion
    : app?.enabled
      ? app.activeVersion
      : undefined;
  const open = (focus: Focus) => setChoice({ seen: newest?.key, focus });
  const close = () => setChoice({ seen: newest?.key });
  function change(project: HostedApp, message: Message, selection?: AppSelection) {
    if (
      !draft.selectApp({
        name: project.name,
        target: { id: project.id, ...(selection && { selection }) },
      })
    )
      return false;
    if (group) draft.quote(messageReference(message));
    if (!wide) close();
    return true;
  }
  const panel = app && candidate && catalog && (
    <>
      <div className="flex h-12 shrink-0 items-center gap-2 border-b bg-card px-3">
        <h2 className="min-w-0 flex-1 truncate text-title">{app.name}</h2>
        {app.canManage && (
          <Button asChild size="sm" variant="ghost" className="max-md:h-10">
            <Link to={paths.app(app.id)}>设置</Link>
          </Button>
        )}
        <Button size="icon" variant="ghost" aria-label="关闭应用" onClick={close}>
          <Icon name="close" />
        </Button>
      </div>
      {version ? (
        <catalog.Frame
          key={app.id + ":" + version + ":" + candidate.preview}
          app={app}
          version={version}
          preview={candidate.preview}
          onSelect={(selection) => change(app, candidate.message, selection)}
        />
      ) : (
        <div className="m-auto flex flex-col items-center gap-3 text-body-sm text-muted-foreground">
          {app.enabled && app.activeVersion ? (
            <>
              <p>应用已发布</p>
              <Button onClick={() => open({ ...candidate, preview: false })}>打开应用</Button>
            </>
          ) : (
            <p>应用已停用</p>
          )}
        </div>
      )}
    </>
  );
  return (
    <Apps value={{ catalog, open, change, last }}>
      <div ref={host} className="flex min-h-0 min-w-0 flex-1">
        <ChatCovered value={covered || (!wide && !!panel)}>{children}</ChatCovered>
        {panel &&
          (wide ? (
            <aside
              aria-label="对话中的应用"
              className="flex min-h-0 w-7/12 shrink-0 flex-col border-l"
            >
              {panel}
            </aside>
          ) : (
            <Sheet
              open
              onOpenChange={(value) => {
                if (!value) close();
              }}
            >
              <SheetContent
                side="right"
                title="对话中的应用"
                className="w-full"
                onCloseAutoFocus={(event) => {
                  if (draft.snapshot().app) {
                    event.preventDefault();
                    draft.requestFocus();
                  }
                }}
              >
                {panel}
              </SheetContent>
            </Sheet>
          ))}
      </div>
    </Apps>
  );
}
