/**
 * 登录成员的对话列表。名称和历史消息支持跨对话搜索，也可从行菜单限定到一条对话。
 * 窄屏抽屉和宽屏侧栏共用搜索条件和结果。只有宽屏可以收起成一列 Bot 头像。
 */
import { RUN_STATUS_TEXT } from "#lib/chats/run-result.ts";
import { type ReactNode, useRef } from "react";
import { Link, NavLink } from "react-router";
import {
  sidebarItems,
  type SidebarItem,
  type SidebarSearch,
  type useSidebar,
} from "#lib/chats/sidebar.ts";
import { SidebarMenu } from "./sidebar-menu.tsx";
import { BotAvatar, botTextColor, MemberAvatar } from "#components/graphics/bot-avatar.tsx";
import { Icon, type IconName } from "#components/graphics/icon.tsx";
import { useSidebarMode } from "./layout.tsx";
import { Logo } from "#components/graphics/logo.tsx";
import { WorkingDots } from "#components/status.tsx";
import { Button } from "#components/ui/button.tsx";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "#components/ui/dropdown-menu.tsx";
import { FieldHint, Input } from "#components/ui/input.tsx";
import { formatTime } from "#lib/text/format.ts";
import type { Bot, Chat, Machine, Member } from "@minibot/protocol/api";
import { botLook } from "#lib/bots/machine.ts";
import { usePaths } from "#lib/paths.ts";
import { useAction } from "#lib/use-action.ts";
import { cn } from "#lib/utils.ts";

const row =
  "flex items-center gap-3 rounded-lg px-2.5 hover:bg-accent aria-[current=page]:bg-accent";

// 收起后每一行只有图标，居中，宽度跟着侧栏。
const iconRow =
  "flex items-center justify-center rounded-lg hover:bg-accent aria-[current=page]:bg-accent";

function Round({ children }: { children: ReactNode }) {
  return (
    <span className="inline-flex size-7.5 shrink-0 items-center justify-center rounded-full bg-card text-foreground">
      {children}
    </span>
  );
}

// 未读标记（DESIGN.md `unread-dot`）：8px 的蓝点，只有圆点、不写条数，读屏软件读「有未读消息」。
function UnreadDot() {
  return (
    <span className="inline-flex shrink-0 self-center">
      <span aria-hidden className="size-2 rounded-full bg-brand" />
      <span className="sr-only">有未读消息</span>
    </span>
  );
}

function GroupTitle({ children }: { children: ReactNode }) {
  return (
    <h2 className="flex h-7 items-center px-2.5 text-label-md text-muted-foreground">{children}</h2>
  );
}

function Hint({ children }: { children: ReactNode }) {
  return <p className="px-2.5 pb-1 text-label-sm text-muted-foreground">{children}</p>;
}

/** 外框负责取数据和保存搜索条件，列表未到齐时不显示空状态。 */
export function Sidebar({
  bots,
  chats,
  machines,
  side,
  search,
  me,
  now,
  error,
  onRetry,
  onNewBot,
  onNewChat,
  onLogout,
}: {
  bots: readonly Bot[] | undefined;
  chats: readonly Chat[] | undefined;
  machines: readonly Machine[] | undefined;
  side: ReturnType<typeof useSidebar>;
  search: SidebarSearch;
  me: Member;
  now: number;
  error?: string | undefined;
  onRetry?: () => void;
  onNewBot: () => void;
  onNewChat: () => void;
  onLogout: () => Promise<unknown> | void;
}) {
  const input = useRef<HTMLInputElement>(null);
  const searchButton = useRef<HTMLButtonElement>(null);
  const items = sidebarItems(bots ?? [], chats ?? [], machines ?? []);
  const byId = new Map(items.map((item) => [item.id, item]));
  const direct = items.filter((item) => item.bot);
  const groups = items.filter((item) => !item.bot);
  const needle = side.text.trim().toLowerCase();
  const scope = side.scope && byId.get(side.scope);
  const matches =
    !scope && needle ? items.filter((item) => item.name.toLowerCase().includes(needle)) : [];
  function closeSearch() {
    side.clear();
    requestAnimationFrame(() => searchButton.current?.focus());
  }
  const paths = usePaths();
  const logout = useAction(onLogout);
  const { collapsed, onToggle } = useSidebarMode();
  const createMenu = (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button variant="outline-muted" size="icon" aria-label="新建" title="新建">
          <Icon name="plus" />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align={collapsed ? "start" : "end"}>
        <DropdownMenuItem onSelect={onNewBot}>新建 Bot</DropdownMenuItem>
        <DropdownMenuItem onSelect={onNewChat}>新建群聊</DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
  const footer: { to: string; label: string; icon: IconName }[] = [
    { to: paths.machines, label: "机器", icon: "machine" },
    { to: paths.board(), label: "看板", icon: "board" },
    { to: paths.settings, label: "设置", icon: "settings" },
  ];
  const renderRow = (item: SidebarItem) => {
    const { bot, machine, name, id, lastAt, unread } = item;
    const look = botLook(machine, bot?.running ?? false);
    const working = bot?.running && machine?.online;
    const status = machine
      ? `${machine.name} · ${!machine.online ? "离线" : working ? RUN_STATUS_TEXT.running : "在线"}`
      : "没有机器";
    const to = bot ? paths.bot(bot.id) : paths.chat(id);
    const avatar = bot ? (
      <BotAvatar id={bot.id} mood={look.mood} presence={look.presence} />
    ) : (
      <Round>#</Round>
    );
    if (collapsed)
      return (
        bot && (
          <NavLink
            key={id}
            to={to}
            aria-label={name}
            title={name + "\n" + status}
            className={`${iconRow} relative h-15`}
            onClick={side.clear}
          >
            {avatar}
            {unread && (
              <span className="absolute top-2 right-1.5">
                <UnreadDot />
              </span>
            )}
          </NavLink>
        )
      );
    return (
      <div
        key={id}
        className="relative rounded-lg hover:bg-accent has-[[aria-current=page]]:bg-accent"
        data-action-owner
      >
        <NavLink
          to={to}
          className={cn(row, bot ? "h-15" : "h-10 pr-10 text-body-sm")}
          onClick={side.clear}
        >
          {avatar}
          {bot ? (
            <span className="min-w-0 flex-1">
              <span className="flex items-baseline gap-2 max-md:pr-8">
                <span className="min-w-0 flex-1 truncate text-title">{name}</span>
                {lastAt !== undefined && (
                  <span
                    className={cn(
                      "shrink-0 text-label-sm",
                      unread ? "text-foreground" : "text-muted-foreground",
                    )}
                  >
                    {formatTime(lastAt, now)}
                  </span>
                )}
                {unread && <UnreadDot />}
              </span>
              <span className="flex items-center gap-1.5 pr-7 text-label-md text-muted-foreground">
                {working && <WorkingDots className={botTextColor(bot)} />}
                <span className="truncate">{status}</span>
              </span>
            </span>
          ) : (
            <>
              <span className="min-w-0 flex-1 truncate">{name}</span>
              {unread && <UnreadDot />}
            </>
          )}
        </NavLink>
        <SidebarMenu
          item={item}
          onSearch={() => {
            side.openSearch(item.id);
            setTimeout(() => input.current?.focus(), 0);
          }}
        />
      </div>
    );
  };
  return (
    <nav
      aria-label="侧栏"
      className="flex h-full w-full flex-col gap-0.5 overflow-y-auto bg-sidebar p-2.5"
    >
      {collapsed ? (
        <div className="flex flex-col items-center gap-1 pt-1.5 pb-1">
          <Logo className="mb-1 size-8" />
          <Button
            variant="ghost"
            size="icon"
            aria-label="展开侧栏"
            aria-expanded={false}
            title="展开侧栏"
            onClick={onToggle}
          >
            <Icon name="menu" />
          </Button>
          {createMenu}
        </div>
      ) : side.searching ? (
        <>
          <div className="flex h-12 shrink-0 items-center gap-1 pl-1.5" data-action-owner>
            <Input
              ref={input}
              autoFocus
              type="search"
              aria-label="搜索对话和消息"
              placeholder={scope ? "搜索此对话的消息" : "搜索对话和消息"}
              maxLength={100}
              value={side.text}
              onKeyDown={(event) => {
                if (event.key === "Escape" && !event.nativeEvent.isComposing) {
                  event.preventDefault();
                  closeSearch();
                }
              }}
              onChange={(event) => side.setText(event.target.value)}
            />
            <Button variant="ghost" size="sm" onClick={closeSearch} aria-label="取消搜索">
              取消
            </Button>
          </div>
          {scope && (
            <Button
              variant="ghost"
              size="sm"
              aria-label="退出对话内搜索"
              onClick={() => {
                side.openSearch();
                input.current?.focus();
              }}
            >
              <span className="truncate">搜索「{scope.name}」</span>
              <Icon name="close" />
            </Button>
          )}
        </>
      ) : (
        <div className="flex h-12 shrink-0 items-center gap-2 pr-1 pl-2.5" data-action-owner>
          <Logo className="size-8 shrink-0" />
          <span className="min-w-0 flex-1 truncate text-title font-semibold">minibot</span>
          <Button
            ref={searchButton}
            variant="outline"
            size="icon"
            aria-label="搜索对话和消息"
            title="搜索对话和消息"
            onClick={() => side.openSearch()}
          >
            <Icon name="search" />
          </Button>
          {createMenu}
          {onToggle && (
            <Button
              variant="ghost"
              size="icon-sm"
              aria-label="收起侧栏"
              aria-expanded
              title="收起侧栏"
              onClick={onToggle}
            >
              <Icon name="menu" />
            </Button>
          )}
        </div>
      )}
      {error && (
        <div className="flex items-center gap-2 px-2 text-label-sm text-destructive">
          {!collapsed && <span className="min-w-0 flex-1">{error}</span>}
          <Button variant="outline" size="sm" onClick={onRetry}>
            重试
          </Button>
        </div>
      )}
      <div className="min-h-24 flex-1 space-y-0.5 overflow-y-auto overscroll-contain">
        {!collapsed && (scope || needle) ? (
          <>
            {!scope && matches.length > 0 && (
              <>
                <Hint>对话</Hint>
                {matches.map(renderRow)}
              </>
            )}
            {needle && (
              <>
                <div className="pt-2">
                  <Hint>消息</Hint>
                </div>
                {search.items.map((hit) => {
                  const item = byId.get(hit.chatId);
                  if (!item) return null;
                  const at = hit.text.toLowerCase().indexOf(needle);
                  return (
                    <Link
                      key={hit.id}
                      to={
                        item.bot
                          ? paths.botMessage(item.bot.id, hit.id)
                          : paths.chatMessage(hit.chatId, hit.id)
                      }
                      className="block rounded-lg px-2.5 py-2 hover:bg-accent"
                      onClick={side.clear}
                    >
                      <span className="flex items-center gap-2">
                        <span className="min-w-0 flex-1 truncate text-label-md font-medium">
                          {item.name}
                        </span>
                        <span className="text-label-sm text-muted-foreground">
                          {formatTime(hit.createdAt, now)}
                        </span>
                      </span>
                      <span className="mt-0.5 line-clamp-2 text-body-sm wrap-anywhere text-muted-foreground">
                        {at < 0 ? (
                          hit.text
                        ) : (
                          <>
                            {hit.text.slice(0, at)}
                            <mark className="bg-transparent font-medium text-brand">
                              {hit.text.slice(at, at + needle.length)}
                            </mark>
                            {hit.text.slice(at + needle.length)}
                          </>
                        )}
                      </span>
                    </Link>
                  );
                })}
                <div role="status" className="py-2">
                  {search.loading ? (
                    <Hint>正在搜索</Hint>
                  ) : search.error ? (
                    <>
                      <Hint>{search.error}</Hint>
                      <Button variant="outline" size="sm" onClick={search.load}>
                        重试
                      </Button>
                    </>
                  ) : search.more ? (
                    <Button variant="ghost" size="sm" onClick={search.load}>
                      更多结果
                    </Button>
                  ) : (
                    !search.items.length && (
                      <Hint>
                        {matches.length || scope ? "没有匹配的消息" : "没有匹配的对话或消息"}
                      </Hint>
                    )
                  )}
                </div>
              </>
            )}
          </>
        ) : (
          <>
            {!collapsed && <GroupTitle>Bot</GroupTitle>}
            {!collapsed && bots?.length === 0 && (
              <Button variant="ghost" size="sm" onClick={onNewBot}>
                新建第一个 Bot
              </Button>
            )}
            {direct.map(renderRow)}
            {!collapsed && <GroupTitle>群聊</GroupTitle>}
            {!collapsed && chats && !groups.length && (
              <Button variant="ghost" size="sm" onClick={onNewChat}>
                新建第一个群聊
              </Button>
            )}
            {!collapsed && groups.map(renderRow)}
          </>
        )}
      </div>
      <div className="mt-auto flex flex-col gap-0.5 pt-4">
        {footer.map((link) => (
          <NavLink
            key={link.to}
            to={link.to}
            aria-label={collapsed ? link.label : undefined}
            title={collapsed ? link.label : undefined}
            className={collapsed ? `${iconRow} h-10` : `${row} h-10 text-body-sm`}
          >
            <Round>
              <Icon name={link.icon} />
            </Round>
            {!collapsed && link.label}
          </NavLink>
        ))}
        {collapsed ? (
          <div className="flex h-10 items-center justify-center" title={me.name}>
            <MemberAvatar name={me.name} size={30} />
            <span className="sr-only">{me.name}</span>
          </div>
        ) : (
          <div className="flex h-10 items-center gap-3 pr-1 pl-2.5 text-body-sm">
            <MemberAvatar name={me.name} size={30} />
            <span className="min-w-0 flex-1 truncate">{me.name}</span>
            <Button
              variant="ghost"
              size="sm"
              disabled={logout.pending}
              onClick={() => void logout.run()}
            >
              退出登录
            </Button>
          </div>
        )}
        {logout.error && !collapsed && (
          <FieldHint error className="px-2.5">
            没有退出：{logout.error}
          </FieldHint>
        )}
      </div>
    </nav>
  );
}
