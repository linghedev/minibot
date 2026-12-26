/**
 * 侧栏（PRD P-1，DESIGN.md「侧栏的行」一条）：最上面是 Bot 列表，其下是群聊，底部是机器、看板、设置和当前成员。
 * D3 的未读标记加在 Bot 和群聊的行上（数据是 `Chat` 的 `unread`）：Bot 那一行在第一行时间的右边，群聊那一行在最右边。
 * 只负责显示和跳转，数据由外层给。当前页面对应的那一行由 react-router 的 NavLink 标成 aria-current。
 * 宽屏时可以收起（`useSidebarMode`）：只留 logo、Bot 的头像和底部的入口图标，名称放在悬停提示和 `aria-label` 里，群聊和分组标题不显示。
 */
import { RUN_STATUS_TEXT } from "#lib/chats/run-result.ts";
import type { ReactNode } from "react";
import { NavLink } from "react-router";
import { BotAvatar, botTextColor, MemberAvatar } from "#components/graphics/bot-avatar.tsx";
import { Icon, type IconName } from "#components/graphics/icon.tsx";
import { useSidebarMode } from "./layout.tsx";
import { Logo } from "#components/graphics/logo.tsx";
import { WorkingDots } from "#components/status.tsx";
import { Button } from "#components/ui/button.tsx";
import { FieldHint } from "#components/ui/input.tsx";
import { formatTime } from "#lib/text/format.ts";
import type { Bot, Chat, Machine, Member } from "@minibot/protocol/api";
import { botLook } from "#lib/bots/machine.ts";
import { usePaths } from "#lib/paths.ts";
import { useAction } from "#lib/use-action.ts";
import { cn } from "#lib/utils.ts";

/**
 * 侧栏里的一个 Bot 和它所在的机器。`machine` 没有时是「没有机器」（D1）：空闲的神态、不画在线圆点；
 * `lastAt` 是它自己的对话里最后一条消息的时间，还没有消息时没有；`unread` 是它的对话里有没有我没看过的消息（D3）。
 */
export type SidebarBot = {
  bot: Bot;
  machine?: Machine | undefined;
  lastAt?: number | undefined;
  unread?: boolean;
};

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

function GroupTitle({
  title,
  action,
  onAction,
}: {
  title: string;
  action: string;
  onAction: () => void;
}) {
  return (
    <div className="flex h-9 items-center justify-between pr-1 pl-2.5 text-label-md text-muted-foreground">
      {title}
      <Button variant="ghost" size="icon-sm" aria-label={action} onClick={onAction}>
        <Icon name="plus" />
      </Button>
    </div>
  );
}

function Hint({ children }: { children: ReactNode }) {
  return <p className="px-2.5 pb-1 text-label-sm text-muted-foreground">{children}</p>;
}

/**
 * 侧栏。
 * @param props.bots Bot 列表；`undefined` 表示还没取到（加载中或出错），这时不显示「还没有 Bot」
 * @param props.chats 群聊列表；`undefined` 的含义同上
 * @param props.error Bot 和群聊没取到的原因，显示在列表的位置，旁边有「重试」
 * @param props.now 显示最近说话时间用的当前时刻
 * @param props.onNewBot 点了 Bot 标题旁的「+」
 * @param props.onNewChat 点了群聊标题旁的「+」
 * @param props.onLogout 点了当前成员那一行的「退出登录」。返回的 Promise 被拒绝时在那一行下面显示原因
 */
export function Sidebar({
  bots,
  chats,
  me,
  now,
  error,
  onRetry,
  onNewBot,
  onNewChat,
  onLogout,
}: {
  bots: readonly SidebarBot[] | undefined;
  chats: readonly Extract<Chat, { kind: "group" }>[] | undefined;
  me: Member;
  now: number;
  error?: string | undefined;
  onRetry?: () => void;
  onNewBot: () => void;
  onNewChat: () => void;
  onLogout: () => Promise<unknown> | void;
}) {
  const paths = usePaths();
  const logout = useAction(onLogout);
  const { collapsed, onToggle } = useSidebarMode();
  const footer: { to: string; label: string; icon: IconName }[] = [
    { to: paths.machines, label: "机器", icon: "machine" },
    { to: paths.board(), label: "看板", icon: "board" },
    { to: paths.settings, label: "设置", icon: "settings" },
  ];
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
          <Button
            variant="ghost"
            size="icon-sm"
            aria-label="新建 Bot"
            title="新建 Bot"
            onClick={onNewBot}
          >
            <Icon name="plus" />
          </Button>
        </div>
      ) : (
        <>
          <div className="flex items-center gap-2 pt-1.5 pr-1 pb-1 pl-2.5">
            <Logo className="size-8" />
            <span className="flex-1 text-title font-semibold">minibot</span>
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
          <GroupTitle title="Bot" action="新建 Bot" onAction={onNewBot} />
        </>
      )}
      {error && (
        <div
          className={cn(
            "flex items-center gap-2 pb-1 text-label-sm text-destructive",
            collapsed ? "justify-center" : "px-2.5",
          )}
          title={collapsed ? error : undefined}
        >
          {!collapsed && <span className="min-w-0 flex-1">{error}</span>}
          <Button variant="outline" size="sm" onClick={onRetry}>
            重试
          </Button>
        </div>
      )}
      {!collapsed && bots?.length === 0 && <Hint>还没有 Bot。点上面的 + 新建一个。</Hint>}
      {bots?.map(({ bot, machine, lastAt, unread }) => {
        const online = machine?.online ?? false;
        const look = botLook(machine, bot.running);
        const status = machine
          ? `${machine.name} · ${!online ? "离线" : bot.running ? RUN_STATUS_TEXT.running : "在线"}`
          : "没有机器";
        if (collapsed)
          return (
            <NavLink
              key={bot.id}
              to={paths.bot(bot.id)}
              aria-label={bot.name}
              title={`${bot.name}\n${status}`}
              className={`${iconRow} relative h-15`}
            >
              <BotAvatar id={bot.id} mood={look.mood} presence={look.presence} />
              {unread && (
                <span className="absolute top-2 right-1.5">
                  <UnreadDot />
                </span>
              )}
            </NavLink>
          );
        return (
          <NavLink key={bot.id} to={paths.bot(bot.id)} className={`${row} h-15`}>
            <BotAvatar id={bot.id} mood={look.mood} presence={look.presence} />
            <span className="min-w-0 flex-1">
              <span className="flex items-baseline gap-2">
                <span className="min-w-0 flex-1 truncate text-title">{bot.name}</span>
                {lastAt && (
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
              <span className="flex items-center gap-1.5 text-label-md text-muted-foreground">
                {online && bot.running && <WorkingDots className={botTextColor(bot)} />}
                <span className="truncate">{status}</span>
              </span>
            </span>
          </NavLink>
        );
      })}
      {!collapsed && <GroupTitle title="群聊" action="新建群聊" onAction={onNewChat} />}
      {!collapsed && chats?.length === 0 && (
        <Hint>还没有群聊。点上面的 + 新建一个，在里面 @ 几个 Bot 一起做事。</Hint>
      )}
      {!collapsed &&
        chats?.map((chat) => (
          <NavLink key={chat.id} to={paths.chat(chat.id)} className={`${row} h-10 text-body-sm`}>
            <Round>#</Round>
            <span className="min-w-0 flex-1 truncate">{chat.name}</span>
            {chat.unread && <UnreadDot />}
          </NavLink>
        ))}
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
