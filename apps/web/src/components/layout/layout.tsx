/**
 * 页面的外框：左侧栏加主区域（窄屏时侧栏收进抽屉），普通页面的标题区，以及空状态、加载中、没取到、找不到这几种占位。
 * 侧栏和主区域各自滚动，切换页面时保留侧栏的搜索和分组状态。
 * 宽屏的侧栏可以收起成一列头像，收没收起存在这个浏览器的 localStorage 里，读写失败时当作展开；侧栏通过 `useSidebarMode` 知道。
 */
import { createContext, type ReactNode, useContext, useEffect, useRef, useState } from "react";
import { useLocation } from "react-router";
import { BotAvatar, type BotMood } from "#components/graphics/bot-avatar.tsx";
import { Icon } from "#components/graphics/icon.tsx";
import { Logo } from "#components/graphics/logo.tsx";
import { WorkingDots } from "#components/status.tsx";
import { Button } from "#components/ui/button.tsx";
import { Sheet, SheetContent } from "#components/ui/sheet.tsx";
import { cn } from "#lib/utils.ts";

/** 没有具体的 Bot 可以画时用的头像 id：登录前的几页，以及没取到、找不到的占位。 */
export const PLACEHOLDER_BOT_ID = "minibot";

const COLLAPSED_KEY = "minibot.sidebar-collapsed";

/** 侧栏现在的样子：`collapsed` 是收起成一列头像；`onToggle` 只在宽屏的侧栏里有，窄屏的抽屉总是展开、不能收起。 */
export type SidebarMode = { collapsed: boolean; onToggle?: () => void };

const SidebarModeContext = createContext<SidebarMode>({ collapsed: false });

/** 侧栏里用：现在是不是收起了，以及收起、展开的开关。不在 `Shell` 里时总是展开、没有开关。 */
export function useSidebarMode(): SidebarMode {
  return useContext(SidebarModeContext);
}

function readCollapsed() {
  try {
    return localStorage.getItem(COLLAPSED_KEY) === "1";
  } catch {
    // 隐私模式或禁用了站点数据时读不了，按展开处理。
    return false;
  }
}

/** 导航在宽屏常驻时，打开浮层的按钮会被隐藏。观察按钮可以同时处理窗口和侧栏宽度的变化。 */
export function useCompactNavigation() {
  const [open, setOpen] = useState(false);
  const trigger = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    const button = trigger.current;
    if (!open || !button) return;
    const observer = new ResizeObserver(() => {
      if (!button.offsetWidth) setOpen(false);
    });
    observer.observe(button);
    return () => observer.disconnect();
  }, [open]);
  return { open, setOpen, trigger };
}

function MobileSidebar({ sidebar }: { sidebar: ReactNode }) {
  const { open, setOpen, trigger } = useCompactNavigation();
  return (
    <>
      <div
        data-action-owner
        className="flex h-12 shrink-0 items-center gap-2 border-b px-2 md:hidden"
      >
        <Button
          ref={trigger}
          variant="ghost"
          size="icon"
          aria-label="打开侧栏"
          aria-expanded={open}
          onClick={() => setOpen(true)}
        >
          <Icon name="menu" />
        </Button>
        <Logo className="size-7" />
        <span className="text-title font-semibold">minibot</span>
      </div>
      <Sheet open={open} onOpenChange={setOpen}>
        <SheetContent
          title="侧栏"
          onEscapeKeyDown={(event) => {
            // 抽屉在捕获阶段处理 Esc，搜索框需要先用它退出搜索。
            if (event.target instanceof HTMLInputElement && event.target.type === "search") {
              event.preventDefault();
            }
          }}
        >
          {sidebar}
        </SheetContent>
      </Sheet>
    </>
  );
}

/**
 * 侧栏加主区域。宽屏时侧栏固定在左边；窄于 768px 时收起，顶部出现菜单按钮，点了从左边滑出。
 * 跳到别的页面后抽屉自动收起。
 * @param props.notice 影响整个页面的提示（和 server 的连接断了），显示在主区域最上面一行
 */
export function Shell({
  sidebar,
  notice,
  children,
}: {
  sidebar: ReactNode;
  notice?: ReactNode;
  children: ReactNode;
}) {
  const { key } = useLocation();
  const [collapsed, setCollapsed] = useState(readCollapsed);
  const toggle = () => {
    setCollapsed(!collapsed);
    try {
      localStorage.setItem(COLLAPSED_KEY, collapsed ? "0" : "1");
    } catch {
      // 存不下只影响下次打开时的样子，这次照样收起或展开。
    }
  };
  return (
    <div className="flex h-dvh bg-background">
      <aside
        className={cn(
          "hidden shrink-0 border-r md:flex",
          collapsed ? "w-sidebar-collapsed" : "w-sidebar",
        )}
      >
        <SidebarModeContext value={{ collapsed, onToggle: toggle }}>{sidebar}</SidebarModeContext>
      </aside>
      <div className="flex min-w-0 flex-1 flex-col">
        {/* 仅抽屉随导航重建。后退会复用旧地址的 key，不能据此恢复上次打开的抽屉。 */}
        <MobileSidebar key={key} sidebar={sidebar} />
        {notice && (
          <p
            role="status"
            className="empty:hidden shrink-0 bg-attention-container px-4 py-1.5 text-center text-label-sm text-attention"
          >
            {notice}
          </p>
        )}
        <main className="min-h-0 flex-1">{children}</main>
      </div>
    </div>
  );
}

/** 普通页面（机器、资料库）：居中、最宽 1120px，上面是标题和右侧的操作，整页滚动。 */
export function Page({
  title,
  description,
  actions,
  narrow = false,
  children,
}: {
  title: string;
  description?: ReactNode;
  actions?: ReactNode;
  /** 只有一列表单的页面用窄一点的宽度（860px）。 */
  narrow?: boolean;
  children: ReactNode;
}) {
  return (
    <div className="h-full overflow-y-auto">
      <div
        className={cn(
          "mx-auto flex flex-col gap-6 px-4 py-8 md:px-6",
          narrow ? "max-w-content" : "max-w-page",
        )}
      >
        <header className="flex flex-wrap items-end justify-between gap-3">
          <div className="space-y-1">
            <h1 className="text-headline-lg">{title}</h1>
            {description && <p className="text-body-sm text-muted-foreground">{description}</p>}
          </div>
          {actions && <div className="flex gap-2">{actions}</div>}
        </header>
        {children}
      </div>
    </div>
  );
}

/** 空状态：一个大一点的 Bot 头像、一句话说这里会有什么，以及怎么让它有。 */
export function EmptyState({
  botId,
  mood = "idle",
  title,
  children,
}: {
  botId: string;
  mood?: BotMood;
  title: string;
  children?: ReactNode;
}) {
  return (
    <div className="flex flex-col items-center gap-3 px-6 py-12 text-center">
      <BotAvatar id={botId} size={72} mood={mood} />
      <p className="text-title">{title}</p>
      {children && <div className="max-w-sm text-body-sm text-muted-foreground">{children}</div>}
    </div>
  );
}

/** 加载中：数据还没取到时占住页面的位置。 */
export function Loading({ label = "正在读取" }: { label?: string }) {
  return (
    <p
      role="status"
      className="flex items-center justify-center gap-2 px-6 py-12 text-body-sm text-muted-foreground"
    >
      <WorkingDots className="text-brand" />
      {label}
    </p>
  );
}

/**
 * 数据没取到：说哪样东西没取到、server 给的原因，以及一个「重试」。
 * @param props.what 没取到的东西，如「机器列表」
 * @param props.error 可以直接显示的原因
 */
export function LoadError({
  what,
  error,
  onRetry,
}: {
  what: string;
  error: string;
  onRetry: () => void;
}) {
  return (
    <EmptyState botId={PLACEHOLDER_BOT_ID} mood="sad" title={`${what}没取到`}>
      {error}
      <div className="mt-4">
        <Button variant="outline" size="sm" onClick={onRetry}>
          重试
        </Button>
      </div>
    </EmptyState>
  );
}

/** 地址里的 Bot、群聊或页面不存在。`what` 写在「找不到这个」后面，以英文开头的前面留一个空格（「 Bot」）。 */
export function NotFound({ what }: { what: string }) {
  return (
    <EmptyState botId={PLACEHOLDER_BOT_ID} mood="sad" title={`找不到这个${what}`}>
      它可能已经被删除了。
    </EmptyState>
  );
}
