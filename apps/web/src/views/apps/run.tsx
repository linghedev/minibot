/** 从全局应用入口打开正式页面，保留侧栏与原对话的未发送内容。草稿只在明确试用时打开。 */
import type { HostedApp } from "@minibot/protocol/api";
import type { ComponentType } from "react";
import { Link, useNavigate } from "react-router";
import { useChatEntry } from "#components/chat/session.tsx";
import { StartActions } from "#components/chat/start-actions.tsx";
import type { FrameProps } from "#components/chat/app-frame.tsx";
import { PinApp } from "#components/layout/app-pins.tsx";
import { Button } from "#components/ui/button.tsx";
import { usePaths } from "#lib/paths.ts";

/** 正式版切换后重建沙箱。选中元素只准备一条修改请求，仍由成员决定是否发送。 */
export function RunAppView({ app, Frame }: { app: HostedApp; Frame: ComponentType<FrameProps> }) {
  const paths = usePaths();
  const navigate = useNavigate();
  const { bots, get } = useChatEntry();
  const author =
    bots?.find((bot) => bot.id === app.botId) ?? (bots?.length === 1 ? bots[0] : undefined);
  const version = app.enabled && app.activeVersion;
  return (
    <div className="flex h-full min-w-0 flex-col">
      <header className="flex shrink-0 flex-wrap items-center gap-1 border-b px-3 py-2">
        <h1 className="min-w-0 flex-1 truncate text-title" title={app.name}>
          {app.name}
        </h1>
        {version && <PinApp app={app} />}
        {app.canManage && <StartActions kind="apps" app={app} bot={author} />}
        <Button size="sm" className="max-md:h-10" variant="ghost" asChild>
          <Link to={paths.app(app.id)}>{app.canManage ? "设置" : "详情"}</Link>
        </Button>
      </header>
      {version ? (
        <Frame
          key={app.id + ":" + version}
          app={app}
          preview={false}
          version={version}
          onSelect={
            author && app.canManage
              ? (selection) => {
                  const draft = get(author.chatId).draft;
                  if (!draft.selectApp({ name: app.name, target: { id: app.id, selection } }))
                    return false;
                  void navigate(paths.bot(author.id));
                  return true;
                }
              : undefined
          }
        />
      ) : (
        <div className="m-auto flex flex-col items-center gap-3 text-body-sm">
          <p>{app.enabled ? "应用还没有发布" : "应用已停用"}</p>
          <Button variant="outline" asChild>
            <Link to={paths.apps}>全部应用</Link>
          </Button>
        </div>
      )}
    </div>
  );
}
