/**
 * 登录成员的对话列表。置顶、自定义分组、Bot 和群聊按最近活动展示。搜索可跨对话，也可从行菜单限定到一条对话。
 * 宽屏收起后只显示 Bot 头像，窄屏抽屉和宽屏共用同一份搜索结果与显示偏好。
 */
import { type ReactNode, useRef, useState } from "react";
import { Link, NavLink } from "react-router";
import {
  sidebarSummary,
  sidebarItems,
  sidebarSections,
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
import { Input } from "#components/ui/input.tsx";
import { formatTime } from "#lib/text/format.ts";
import { zh } from "#lib/text/spacing.ts";
import type { Bot, Chat, Member, Project } from "@minibot/protocol/api";
import { botLook } from "#lib/bots/machine.ts";
import { usePaths } from "#lib/paths.ts";
import { cn } from "#lib/utils.ts";

const rowStyle = "flex items-center rounded-lg hover:bg-accent aria-[current=page]:bg-selected";
const row = `${rowStyle} gap-2.5 px-2`;

// 收起后每一行只有图标，居中，宽度跟着侧栏。
const iconRow = `${rowStyle} justify-center`;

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
  unreadAnnouncements = 0,
  inboxCount,
  bots,
  chats,
  side,
  search,
  me,
  now,
  error,
  onRetry,
  onNewBot,
  onNewChat,
  pendingApproval = false,
  projects,
  onNewProject,
}: {
  unreadAnnouncements?: number;
  pendingApproval?: boolean;
  inboxCount?: number;
  bots: readonly Bot[] | undefined;
  chats: readonly Chat[] | undefined;
  side: ReturnType<typeof useSidebar>;
  search: SidebarSearch;
  me: Member;
  now: number;
  error?: string | undefined;
  onRetry?: () => void;
  onNewBot: () => void;
  onNewChat: () => void;
  projects?: Project[] | undefined;
  onNewProject?: () => void;
}) {
  const input = useRef<HTMLInputElement>(null);
  const searchButton = useRef<HTMLButtonElement>(null);
  const [folded, setFolded] = useState(new Set<string>());
  const [reveal, setReveal] = useState(false);
  const items = sidebarItems(bots ?? [], chats ?? [], side.prefs);
  const byId = new Map(items.map((item) => [item.id, item]));
  const { pinned, hidden, custom, bots: direct, groups } = sidebarSections(items);
  const names = [...new Set(items.flatMap((item) => (item.pref.group ? [item.pref.group] : [])))];
  const needle = side.text.trim().toLowerCase();
  const scope = side.scope && byId.get(side.scope);
  const matches = scope
    ? []
    : items.filter((item) =>
        [item.name, item.pref.group].some((value) => value?.toLowerCase().includes(needle)),
      );
  function visit(item: SidebarItem) {
    if (item.pref.unread) side.change(item.id, { unread: false });
    side.clear();
  }
  function closeSearch() {
    side.clear();
    requestAnimationFrame(() => searchButton.current?.focus());
  }
  const paths = usePaths();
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
        {onNewProject && <DropdownMenuItem onSelect={onNewProject}>新建项目</DropdownMenuItem>}
      </DropdownMenuContent>
    </DropdownMenu>
  );
  const footer: { to: string; label: string; icon: IconName }[] = [
    { to: paths.announcements, label: "公告", icon: "bell" },
    { to: paths.roles, label: "分工", icon: "board" },
    { to: paths.approvals, label: "审批", icon: "check" },
    { to: paths.board, label: "编排看板", icon: "board" },
    { to: paths.blueprints, label: "模板中心", icon: "board" },
    { to: paths.triggers, label: "事件触发", icon: "link" },
    { to: paths.milestones, label: "里程碑", icon: "clock" },
    { to: paths.oncall, label: "值班", icon: "clock" },
    { to: paths.retros, label: "回顾", icon: "board" },
    { to: paths.standups, label: "站会", icon: "board" },
    { to: paths.nudges, label: "催办", icon: "bell" },
    { to: paths.agendas, label: "议程", icon: "clock" },
    ...(inboxCount === undefined
      ? []
      : [{ to: paths.inbox, label: "待我处理", icon: "bell" as const }]),
    { to: paths.devices, label: "设备", icon: "machine" },
    { to: paths.knowledge, label: "知识库", icon: "memory" },
    { to: paths.calendar, label: "日历", icon: "clock" },
    { to: paths.bookmarks, label: "书签", icon: "link" },
    { to: paths.glossary, label: "术语表", icon: "memory" },
    { to: paths.goals, label: "目标", icon: "target" },
    { to: paths.teamSkills, label: "技能库", icon: "skill" },
    { to: paths.decisions, label: "决策记录", icon: "check" },
    { to: paths.artifacts, label: "产物库", icon: "board" },
    { to: paths.tables, label: "数据表", icon: "board" },
    { to: paths.drafts, label: "待确认", icon: "check" },
    { to: paths.forms, label: "收集表单", icon: "board" },
    { to: paths.blockers, label: "阻塞", icon: "pause" },
    { to: paths.incidents, label: "事故", icon: "clock" },
    { to: paths.releaseChecks, label: "发布检查", icon: "check" },
    { to: paths.requests, label: "需求池", icon: "board" },
    { to: paths.sprints, label: "迭代", icon: "board" },
    { to: paths.snippets, label: "代码片段", icon: "terminal" },
    { to: paths.meetings, label: "会议记录", icon: "board" },
    { to: paths.timeLogs, label: "工时", icon: "clock" },
    { to: paths.weekly, label: "周报", icon: "board" },
    { to: paths.library, label: "资料库", icon: "file" },
    { to: paths.bugs, label: "缺陷", icon: "board" },
    { to: paths.releases, label: "发布说明", icon: "edit" },
  ];
  const settingsLabel = zh`${me.name}的设置`;
  const renderRow = (item: SidebarItem) => {
    const { bot, name, id, lastAt, unread, preview, waiting } = item;
    const look = bot && botLook(bot);
    const working = bot && look?.mood === "working";
    const status = look?.status || (waiting ? "等待你的回复" : "");
    const summary = sidebarSummary(status, preview);
    const to = bot ? paths.bot(bot.id) : paths.chat(id);
    const avatar =
      bot && look ? (
        <BotAvatar id={bot.id} size={36} mood={look.mood} presence={look.presence} />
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
            title={name + "\n" + summary}
            className={`${iconRow} relative h-13.5`}
            onClick={() => visit(item)}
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
      <div key={id} className="relative rounded-lg" data-action-owner>
        <NavLink to={to} className={`${row} h-13.5`} onClick={() => visit(item)}>
          {avatar}
          <span className="flex min-w-0 flex-1 flex-col gap-px">
            <span className="flex items-baseline gap-1.5 max-md:pr-8">
              <span className="min-w-0 flex-1 truncate text-title">{name}</span>
              {lastAt !== undefined && (
                <span
                  className={cn(
                    "shrink-0 text-label-sm",
                    unread ? "text-foreground" : "text-faint-foreground",
                  )}
                >
                  {formatTime(lastAt, now)}
                </span>
              )}
              {unread && <UnreadDot />}
            </span>
            <span className="flex items-center gap-1.5 pr-7 text-label-md text-muted-foreground">
              {working && <WorkingDots className={botTextColor(bot)} />}
              <span className={cn("truncate", waiting && !working && "text-attention")}>
                {summary}
              </span>
            </span>
          </span>
        </NavLink>
        <SidebarMenu
          item={item}
          side={side}
          groups={names}
          onSearch={() => {
            side.openSearch(item.id);
            setTimeout(() => input.current?.focus(), 0);
          }}
        />
      </div>
    );
  };
  const renderSection = (name: string, list: SidebarItem[]) => {
    const closed = folded.has(name);
    return (
      <section key={name}>
        {!collapsed && (
          <button
            type="button"
            aria-expanded={!closed}
            className="flex h-9 w-full cursor-pointer items-center gap-1 rounded-md px-2 text-label-md text-muted-foreground hover:text-foreground"
            onClick={() => {
              const next = new Set(folded);
              if (closed) next.delete(name);
              else next.add(name);
              setFolded(next);
            }}
          >
            <Icon name={closed ? "chevron-right" : "chevron-down"} />
            <span className="truncate">{name}</span>
          </button>
        )}
        {(collapsed || !closed) && list.map(renderRow)}
      </section>
    );
  };
  return (
    <nav
      aria-label="侧栏"
      className="flex h-full w-full flex-col gap-1 overflow-y-auto bg-sidebar p-3"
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
      {side.temporary && !collapsed && <Hint>浏览器无法保存，整理结果仅本次有效。</Hint>}
      {error && (
        <div className="flex items-center gap-2 px-2 text-label-sm text-destructive">
          {!collapsed && <span className="min-w-0 flex-1">{error}</span>}
          <Button variant="outline" size="sm" onClick={onRetry}>
            重试
          </Button>
        </div>
      )}
      <div className="min-h-24 flex-1 space-y-1 overflow-y-auto overscroll-contain">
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
                      onClick={() => visit(item)}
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
            {onNewProject && (
              <section>
                {collapsed ? (
                  <NavLink to={paths.projects} className={iconRow + " h-10"} aria-label="项目">
                    <Icon name="board" />
                  </NavLink>
                ) : (
                  <>
                    <div className="flex items-center justify-between">
                      <Link
                        className="px-2.5 text-label-md text-muted-foreground hover:text-foreground"
                        to={paths.projects}
                      >
                        项目
                      </Link>
                      <Button
                        variant="ghost"
                        size="icon-sm"
                        aria-label="新建项目"
                        title="新建项目"
                        onClick={onNewProject}
                      >
                        <Icon name="plus" />
                      </Button>
                    </div>
                    {projects
                      ?.filter((p) => !p.archived)
                      .map((p) => (
                        <NavLink
                          key={p.id}
                          to={paths.project(p.id)}
                          className={row + " h-9 text-body-sm"}
                        >
                          <span
                            className="ml-1 size-2.5 shrink-0 rounded-full"
                            style={{ backgroundColor: `var(--bot-${p.color})` }}
                          />
                          <span className="truncate">{p.name}</span>
                        </NavLink>
                      ))}
                    {projects?.some((p) => p.archived) && (
                      <Link
                        className={row + " h-8 text-label-md text-muted-foreground"}
                        to={paths.projects}
                      >
                        查看已归档项目
                      </Link>
                    )}
                  </>
                )}
              </section>
            )}
            {pinned.length > 0 && (
              <section>
                {!collapsed && <Hint>置顶</Hint>}
                {pinned.map(renderRow)}
              </section>
            )}
            {[...custom].map(([name, list]) => renderSection(name, list))}
            {!collapsed && <GroupTitle>Bot</GroupTitle>}
            {!collapsed && bots?.length === 0 && (
              <Button variant="ghost" size="sm" onClick={onNewBot}>
                新建第一个 Bot
              </Button>
            )}
            {direct.map(renderRow)}
            {!collapsed && <GroupTitle>群聊</GroupTitle>}
            {!collapsed && chats && !chats.some((c) => c.kind === "group") && (
              <Button variant="ghost" size="sm" onClick={onNewChat}>
                新建第一个群聊
              </Button>
            )}
            {!collapsed && groups.map(renderRow)}
            {!collapsed && hidden.length > 0 && (
              <section>
                <Button
                  variant="ghost"
                  size="sm"
                  aria-expanded={reveal}
                  onClick={() => setReveal(!reveal)}
                >
                  <Icon name={reveal ? "chevron-down" : "chevron-right"} />
                  已隐藏 · {hidden.length}
                </Button>
                {reveal && hidden.map(renderRow)}
              </section>
            )}
          </>
        )}
      </div>
      <div className="mt-auto flex flex-col gap-0.5 pt-2">
        {footer.map((link) => (
          <NavLink
            key={link.to}
            to={link.to}
            aria-label={collapsed ? link.label : undefined}
            title={collapsed ? link.label : undefined}
            className={collapsed ? `${iconRow} relative h-10` : `${row} h-10 text-body-sm`}
          >
            <Round>
              <Icon name={link.icon} />
            </Round>
            {!collapsed && link.label}
            {link.to === paths.announcements && unreadAnnouncements > 0 && (
              <span
                className="text-label-md text-brand"
                aria-label={unreadAnnouncements + " 条未读公告"}
              >
                {collapsed ? "•" : unreadAnnouncements}
              </span>
            )}
            {!collapsed && link.to === paths.approvals && pendingApproval && (
              <span
                className="size-2 rounded-full bg-brand"
                aria-label="有待我审批的事项"
                role="img"
              />
            )}
            {link.to === paths.inbox && !!inboxCount && (
              <span
                className={
                  collapsed
                    ? "absolute right-0 top-0 rounded-full bg-primary px-1 text-label-sm text-primary-foreground"
                    : "ml-auto rounded-full bg-primary px-2 text-label-sm text-primary-foreground"
                }
              >
                {inboxCount}
              </span>
            )}
          </NavLink>
        ))}
        <NavLink
          to={paths.settings}
          aria-label={settingsLabel}
          title={settingsLabel}
          className={cn(
            collapsed ? iconRow : row,
            "h-12 gap-2 text-muted-foreground hover:text-foreground aria-[current=page]:text-foreground",
          )}
        >
          <MemberAvatar member={me} size={36} />
          {!collapsed && <span className="truncate text-title">{me.name}</span>}
        </NavLink>
      </div>
    </nav>
  );
}
