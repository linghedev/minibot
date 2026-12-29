/**
 * 登录后的外框（PRD P-1）：左边是侧栏（Bot 列表、群聊列表、底部的几个入口和当前成员），右边是当前地址对应的页面。
 * 它挂着的时候保持和 server 的 `/ws` 连接，侧栏和各页面的数据由连接上的事件保持最新；标签页标题的未读条数、Bot 页的标题和图标、浏览器通知（D3）也由它挂着。
 * 它提供 Bot 头像、文件预览和当前成员的对话状态。
 */
import { useSearchHighlight } from "#components/search-highlight.tsx";
import { SearchView } from "#views/search.tsx";
import { Button } from "#components/ui/button.tsx";
import { ChatSession } from "#components/chat/session.tsx";
import type { Bot, FileRef, Member } from "@minibot/protocol/api";
import { useInfiniteQuery, useQuery } from "@tanstack/react-query";
import { useEffect, useMemo, useState } from "react";
import { Outlet, useMatch, useNavigate } from "react-router";
import { NewChatDialog } from "#components/bots/create-dialogs.tsx";
import { FileTextProvider, FileTextView } from "#components/files/file-preview.tsx";
import { BotLooksProvider, botLook } from "#components/graphics/bot-avatar.tsx";
import { botAvatarFavicon } from "#components/graphics/bot-avatar-shapes.ts";
import { Shell } from "#components/layout/layout.tsx";
import { Sidebar } from "#components/layout/sidebar.tsx";
import { errorText } from "#lib/errors.ts";
import { useLiveConnection, useLiveStatus } from "#lib/live/live.ts";
import { usePaths } from "#lib/paths.ts";
import { botQueries } from "#lib/bots/queries.ts";
import { useBriefing } from "#lib/briefing/queries.ts";
import { BriefingView } from "#views/briefing.tsx";
import { accountQueries } from "#lib/account/queries.ts";
import { useSidebar } from "#lib/chats/sidebar.ts";
import { chatQueries, useCreateChat } from "#lib/chats/queries.ts";
import { fileQueries, uploadFile } from "#lib/files/queries.ts";
import { useNotifications } from "#lib/notify/use-notifications.ts";
import { useNow } from "#lib/use-now.ts";
import { ArchiveReader } from "#views/docs/reader.tsx";
import { DeviceApprovalsShell } from "./device-approvals.tsx";
import { NewBot } from "./new-bot.tsx";

// 预览里按文字显示的文件，内容向 server 取，取过的不再取（见 `fileQueries.text`）。
function ServerFileText({ file }: { file: FileRef }) {
  const text = useQuery(fileQueries.text(file.id));
  return (
    <FileTextView
      file={file}
      text={text.data}
      error={text.isError ? errorText(text.error) : undefined}
      onRetry={() => void text.refetch()}
    />
  );
}

function ServerArchive({ file }: { file: FileRef }) {
  const archive = useQuery(fileQueries.archive(file.id));
  if (archive.data) return <ArchiveReader key={file.id} snapshot={archive.data} />;
  return (
    <FileTextView
      file={file}
      error={archive.isError ? errorText(archive.error) : undefined}
      onRetry={() => void archive.refetch()}
    />
  );
}

const renderServerFile = (file: FileRef) =>
  file.preview === "mdoc" ? <ServerArchive file={file} /> : <ServerFileText file={file} />;

const DEFAULT_ICON = "/logo.svg";

/**
 * Bot 页的浏览器标签页图标换成这个 Bot 的头像，别的地址是 minibot 的 logo。
 * 颜色从 index.css 的 `--bot-*` 读，和页面里的头像保持一致；只依赖 id 和头像本身，别的字段变了不重写图标。
 */
function useFavicon(bot: Bot | undefined) {
  const id = bot?.id;
  const shape = bot?.avatar?.shape;
  const color = bot?.avatar?.color;
  useEffect(() => {
    const link = document.querySelector<HTMLLinkElement>('link[rel="icon"]');
    if (!link) return;
    const restore = () => {
      link.href = DEFAULT_ICON;
    };
    if (id === undefined) return restore();
    const look = shape !== undefined && color !== undefined ? { shape, color } : botLook(id);
    const fill = getComputedStyle(document.documentElement)
      .getPropertyValue(`--bot-${look.color}`)
      .trim();
    link.href = botAvatarFavicon(look, fill);
    return restore;
  }, [id, shape, color]);
}

/**
 * 外框。里面的页面由路由表决定，渲染在 `<Outlet />` 的位置。
 * @param props.me 当前登录的成员
 */
export function AppShell({ me }: { me: Member }) {
  useLiveConnection(me.id);
  return (
    <DeviceApprovalsShell memberId={me.id}>
      <ConnectedShell me={me} />
    </DeviceApprovalsShell>
  );
}

function ConnectedShell({ me }: { me: Member }) {
  const live = useLiveStatus();
  const briefing = useBriefing(me.id);
  const paths = usePaths();
  const navigate = useNavigate();
  const now = useNow(false);
  const bots = useQuery(botQueries.list());
  const members = useQuery(accountQueries.members());
  // 地址在某个 Bot 的页面下时，标签页写它的名称、图标换成它的头像。
  const botMatch = useMatch("/bots/:botId/*");
  const currentBot = botMatch ? bots.data?.find((b) => b.id === botMatch.params.botId) : undefined;
  useFavicon(currentBot);
  // 只在有 Bot 的头像变了时才变：`select` 的结果经过 TanStack Query 的结构共享，别的字段（如 `running`）变了时还是原来的数组，
  // 下面的 Map 也就不重建，全站的头像不跟着重画。
  const lookPairs = useQuery({
    ...botQueries.list(),
    select: (list) => list.flatMap((b) => (b.avatar ? [[b.id, b.avatar] as const] : [])),
  }).data;
  const looks = useMemo(() => new Map(lookPairs), [lookPairs]);
  const chats = useQuery(chatQueries.list());
  const groupMatch = useMatch("/chats/:chatId/*");
  const currentGroup = chats.data?.find((chat) => chat.id === groupMatch?.params.chatId);
  useNotifications(me, currentGroup?.kind === "group" ? currentGroup.name : currentBot?.name);
  const side = useSidebar(me.id);
  useSearchHighlight();
  const scope = chats.data?.some((chat) => chat.id === side.scope) ? side.scope : undefined;
  const global = useInfiniteQuery(chatQueries.global(scope ? "" : side.q));
  const hits = useInfiniteQuery(chatQueries.search(scope ? side.q : "", scope));
  const createChat = useCreateChat();
  const [newBot, setNewBot] = useState(false);
  const [newChat, setNewChat] = useState(false);

  // Bot 自带工作环境状态，承载它的主机列表只在高级设置等页面需要。
  const lists = [bots, chats];
  const failed = lists.find((q) => q.isError && !q.data);
  const ready = bots.data && chats.data;
  const sidebar = (
    <Sidebar
      bots={ready ? bots.data : undefined}
      briefing={
        <BriefingView
          memberId={me.id}
          chats={chats.data}
          bots={bots.data}
          data={briefing.data}
          error={briefing.isError ? errorText(briefing.error) : undefined}
          onRefresh={() => void briefing.refetch()}
        />
      }
      members={members.data}
      chats={ready ? chats.data : undefined}
      side={side}
      globalResults={
        global.data ? (
          <>
            <SearchView
              key={side.q}
              q={side.q}
              now={now}
              data={{
                items: global.data.pages.flatMap((page) => page.items),
                suggestions: global.data.pages[0]?.suggestions ?? [],
              }}
              close={(hit) => {
                const id =
                  hit.kind === "direct"
                    ? bots.data?.find((b) => b.id === hit.target)?.chatId
                    : hit.kind === "group"
                      ? hit.target
                      : undefined;
                if (id && side.prefs.get(id)?.unread) side.change(id, { unread: false });
                side.clear();
              }}
              replace={side.setText}
            />
            {global.isFetchNextPageError && (
              <p className="text-body-sm text-destructive" role="alert">
                {errorText(global.error)}
              </p>
            )}
            {global.hasNextPage && (
              <Button
                variant="outline"
                size="sm"
                disabled={global.isFetching}
                onClick={() => void global.fetchNextPage({ cancelRefetch: false })}
              >
                {global.isFetchingNextPage
                  ? "正在查找…"
                  : global.isFetchNextPageError
                    ? "重试"
                    : "查找更早的消息"}
              </Button>
            )}
          </>
        ) : global.isError ? (
          <div role="alert">
            {errorText(global.error)}
            <Button size="sm" variant="outline" onClick={() => void global.refetch()}>
              重试
            </Button>
          </div>
        ) : (
          <p role="status" className="p-2 text-body-sm text-muted-foreground">
            正在搜索
          </p>
        )
      }
      search={{
        items: hits.data?.pages.flatMap((page) => page.items) ?? [],
        loading: !side.q || hits.isFetching,
        more: hits.hasNextPage,
        error: hits.isError ? errorText(hits.error) : undefined,
        load: () => {
          if (hits.hasNextPage) void hits.fetchNextPage();
          else void hits.refetch();
        },
      }}
      me={me}
      now={now}
      error={failed ? `Bot 和群聊没取到：${errorText(failed.error)}` : undefined}
      onRetry={() => {
        for (const q of lists) if (q.isError) void q.refetch();
      }}
      onNewBot={() => setNewBot(true)}
      onNewChat={() => setNewChat(true)}
    />
  );
  return (
    <BotLooksProvider value={looks}>
      <FileTextProvider value={renderServerFile}>
        <Shell
          sidebar={sidebar}
          notice={
            live === "reconnecting" &&
            "和 server 的实时连接断了，正在重连。这期间页面上的状态可能不是最新的。"
          }
        >
          <ChatSession
            key={me.id}
            chats={chats.data}
            bots={bots.data}
            upload={uploadFile}
            onNewBot={() => setNewBot(true)}
          >
            <Outlet />
          </ChatSession>
          <NewBot open={newBot} onOpenChange={setNewBot} />
          <NewChatDialog
            open={newChat}
            onOpenChange={setNewChat}
            meId={me.id}
            members={
              members.data
                ? { data: members.data }
                : {
                    error: members.isError ? errorText(members.error) : undefined,
                    onRetry: () => void members.refetch(),
                  }
            }
            bots={
              bots.data
                ? { data: bots.data }
                : {
                    error: bots.isError ? errorText(bots.error) : undefined,
                    onRetry: () => void bots.refetch(),
                  }
            }
            onCreate={async (body) => {
              const chat = await createChat.mutateAsync(body);
              await navigate(paths.chat(chat.id));
            }}
          />
        </Shell>
      </FileTextProvider>
    </BotLooksProvider>
  );
}
