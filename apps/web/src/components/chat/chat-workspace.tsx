/**
 * 单聊和群聊复用同一工作区。标签只在当前对话内生效，每次都按最新消息、应用目录和权限解析。
 * 应用点选和内容引用只准备草稿，窄屏或放大时先让输入框重新可见。
 */
import {
  messageReference,
  type AppSelection,
  type HostedApp,
  type Message,
} from "@minibot/protocol/api";
import {
  type ReactNode,
  Suspense,
  useCallback,
  useContext,
  useMemo,
  useState,
  useSyncExternalStore,
} from "react";
import { Link } from "react-router";
import { CopyField } from "#components/copy-field.tsx";
import { DownloadButton } from "#components/files/file-card.tsx";
import { FilePreviewBody } from "#components/files/file-preview.tsx";
import { PinApp } from "#components/layout/app-pins.tsx";
import { Loading, LoadError } from "#components/layout/layout.tsx";
import { Button } from "#components/ui/button.tsx";
import { WorkspaceOpener } from "#components/workspace/entry.tsx";
import {
  Workspace,
  useWorkspaceLayout,
  type WorkspacePage,
} from "#components/workspace/workspace.tsx";
import {
  closeTab,
  openTab,
  type Entry,
  type Tabs,
  type Target,
} from "#components/workspace/workspace.logic.ts";
import type { Draft } from "#lib/chats/draft.ts";
import { fileUrl } from "#lib/files/files.ts";
import { usePaths } from "#lib/paths.ts";
import { parseBlocks } from "#lib/text/markdown.ts";
import { observeDelivery } from "./chat-workspace.logic.ts";
import { AppCards } from "./app-card.tsx";
import { ChatCovered } from "./chat-pane.tsx";
import type { ConversationDirectory } from "./conversation.tsx";

const empty: Tabs = { items: [], active: undefined };
type Directory = Pick<ConversationDirectory, "meId" | "apps" | "Document">;

function missing(key: string, title: string, reason: string): WorkspacePage {
  return {
    key,
    title,
    body: (
      <p role="status" className="m-auto p-5 text-body-sm text-muted-foreground">
        {reason}
      </p>
    ),
  };
}

/** 外层用对话 id 作 key，切换聊天时释放所有已打开的沙箱和资源。 */
export function ChatWorkspace({
  children,
  messages,
  draft,
  dir: { meId, apps: catalog, Document },
  group = false,
}: {
  children: ReactNode;
  messages: readonly Message[];
  draft: Draft;
  dir: Directory;
  group?: boolean;
}) {
  const paths = usePaths();
  const layout = useWorkspaceLayout();
  const covered = useContext(ChatCovered);
  const [tabs, setTabs] = useState(empty);
  const sending = useSyncExternalStore(draft.subscribe, () => draft.snapshot().pending);
  const [cursor, setCursor] = useState(() => observeDelivery(messages, meId, false));
  const index = useMemo(() => {
    const byId = new Map<string, Message>();
    const last = new Map<string, string>();
    for (const message of messages) {
      byId.set(message.id, message);
      for (const part of message.parts) if (part.kind === "app") last.set(part.appId, message.id);
    }
    return { byId, last };
  }, [messages]);
  const next = observeDelivery(messages, meId, layout.wide, cursor);
  const pending = next.pending;
  const project = pending && catalog?.items?.get(pending.id);
  // 交付和目录刷新可能以任一顺序到达。成员手动打开或关闭后不再抢回焦点。
  if (pending && project?.canManage && project.previewVersion) {
    setCursor({ ...next, pending: undefined });
    setTabs(openTab(tabs, pending.source, { kind: "app", id: pending.id, preview: true }));
  } else if (next !== cursor) setCursor(next);

  const choose = useCallback((choice: Parameters<typeof setTabs>[0]) => {
    setCursor((old) => (old.pending ? { ...old, pending: undefined } : old));
    setTabs(choice);
  }, []);
  const open = useCallback(
    (source: string, target: Target) => {
      choose((previous) => openTab(previous, source, target));
    },
    [choose],
  );

  function dismiss() {
    choose(empty);
    layout.expand(false);
  }
  function resume() {
    if (layout.wide) layout.expand(false);
    else dismiss();
  }
  function change(app: HostedApp, message: Message, selection?: AppSelection) {
    if (
      !draft.selectApp({ name: app.name, target: { id: app.id, ...(selection && { selection }) } })
    )
      return false;
    if (group) draft.quote(messageReference(message));
    resume();
    return true;
  }

  function page({ key, source, target }: Entry): WorkspacePage {
    const message = index.byId.get(source);
    if (!message) return missing(key, "消息", "原消息已不可用");
    const quote = (text: string) => {
      if (draft.quoteWorkspace(messageReference(message), text, group)) resume();
    };
    switch (target.kind) {
      case "file": {
        const part = message.parts.find((p) => p.kind === "deliverable" && p.file.id === target.id);
        const file =
          part?.kind === "deliverable" && !part.removed
            ? part.file
            : message.attachments?.find((item) => item.id === target.id);
        if (!file?.preview) return missing(key, "文件", "文件已删除或不可预览");
        return {
          key,
          title: file.name,
          quote,
          actions: (
            <>
              {file.preview === "pdf" && (
                <Button asChild variant="ghost" size="sm" className="max-md:h-10">
                  <a href={fileUrl(file.id, true)} target="_blank" rel="noopener noreferrer">
                    单独打开
                  </a>
                </Button>
              )}
              <DownloadButton file={file} />
            </>
          ),
          body: <FilePreviewBody file={file} />,
        };
      }
      case "doc": {
        const part = message.parts.find(
          (p) => p.kind === "doc" && p.docId === target.id && p.seq === target.seq,
        );
        if (part?.kind !== "doc" || !Document) return missing(key, "文档", "文档已不可用");
        return {
          key,
          title: part.title + (part.seq ? " · 第 " + part.seq + " 版" : ""),
          heading: part.seq ? "文档留档" : "在线文档",
          quote,
          actions: (
            <Button asChild variant="ghost" size="sm" className="max-md:h-10">
              <Link to={paths.doc(part.docId, part.seq)} target="_blank" rel="noopener noreferrer">
                单独打开
              </Link>
            </Button>
          ),
          body: (
            <Suspense fallback={<Loading />}>
              <Document id={part.docId} seq={part.seq} />
            </Suspense>
          ),
        };
      }
      case "code": {
        const part = message.parts[target.part];
        const block = part?.kind === "text" ? parseBlocks(part.text)[target.block] : undefined;
        if (block?.kind !== "code") return missing(key, "代码", "原代码已不可用");
        return {
          key,
          title: block.text.trim().split("\n", 1)[0]?.slice(0, 60) || "代码",
          quote,
          body: (
            <div className="min-h-0 flex-1 overflow-auto p-4">
              <CopyField value={block.text} multiline wrap label="复制代码" />
            </div>
          ),
        };
      }
      case "app": {
        if (catalog?.error)
          return {
            key,
            title: "应用",
            body: <LoadError what="应用" error={catalog.error} onRetry={catalog.retry} />,
          };
        const app = catalog?.items?.get(target.id);
        if (!app || !catalog || !message.parts.some((p) => p.kind === "app" && p.appId === app.id))
          return missing(key, "应用", "应用已删除或暂时无权访问");
        const version = target.preview
          ? app.canManage && app.previewVersion
          : app.enabled && app.activeVersion;
        const title = app.name + (target.preview ? " · 草稿" : "");
        if (!version) {
          if (!app.enabled || !app.activeVersion)
            return missing(key, title, app.enabled ? "草稿已不可用" : "应用已停用");
          return {
            key,
            title,
            body: (
              <div className="m-auto flex flex-col items-center gap-3 text-body-sm text-muted-foreground">
                <p>应用已发布</p>
                <Button onClick={() => open(source, { ...target, preview: false })}>
                  打开应用
                </Button>
              </div>
            ),
          };
        }
        return {
          key,
          title,
          actions: (
            <>
              {!target.preview && <PinApp app={app} />}
              {app.canManage && (
                <Button
                  size="sm"
                  variant="ghost"
                  className="max-md:h-10"
                  disabled={sending}
                  onClick={() => change(app, message)}
                >
                  继续修改
                </Button>
              )}
            </>
          ),
          body: (
            <catalog.Frame
              key={version}
              app={app}
              version={version}
              preview={target.preview}
              onSelect={
                app.canManage && key === tabs.active
                  ? (selection) => change(app, message, selection)
                  : undefined
              }
            />
          ),
        };
      }
    }
  }
  return (
    <Workspace
      layout={layout}
      pages={tabs.items.map(page)}
      active={tabs.active}
      quoteDisabled={sending}
      onSwitch={(active) => choose({ ...tabs, active })}
      onClose={(key) => choose(closeTab(tabs, key))}
      onDismiss={dismiss}
    >
      <ChatCovered value={covered || (!!tabs.active && (!layout.wide || layout.expanded))}>
        <AppCards value={{ catalog, change, last: index.last, sending }}>
          <WorkspaceOpener value={open}>{children}</WorkspaceOpener>
        </AppCards>
      </ChatCovered>
    </Workspace>
  );
}
