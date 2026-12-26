/**
 * Bot 页的对话和详情面板（PRD P-2）。路由只决定右边打开哪一页，左边的消息区和输入框始终保留。
 * 空间足够时两边独立滚动，窄屏使用和侧栏同一套抽屉，由它管理焦点和 Esc。
 */
import { type ReactNode, useCallback, useEffect, useId, useRef, useSyncExternalStore } from "react";
import { Link, NavLink, useNavigate } from "react-router";
import type { Bot, Machine } from "@minibot/protocol/api";
import { ChatCovered } from "#components/chat/chat-pane.tsx";
import { BotAvatar } from "#components/graphics/bot-avatar.tsx";
import { Icon } from "#components/graphics/icon.tsx";
import { Button } from "#components/ui/button.tsx";
import { Sheet, SheetContent } from "#components/ui/sheet.tsx";
import { botLook } from "#lib/bots/machine.ts";
import { usePaths } from "#lib/paths.ts";
import { zh } from "#lib/text/spacing.ts";

/** 对话地址收起面板，其他四个地址打开对应的内容。 */
export type BotTab = "chat" | "details" | "routines" | "deliverables" | "settings";

const wide = window.matchMedia("(min-width: 72rem)");

function subscribe(listener: () => void) {
  wide.addEventListener("change", listener);
  return () => wide.removeEventListener("change", listener);
}

const tab =
  "inline-flex h-7 max-md:h-10 items-center justify-center rounded-full px-2.5 text-label-md font-medium whitespace-nowrap text-muted-foreground hover:text-foreground aria-[current=page]:bg-card aria-[current=page]:text-foreground aria-[current=page]:ring-1 aria-[current=page]:ring-border";

/** 由外层用 Bot id 作 key，切换面板时仅替换 children，切换 Bot 时重建对话。 */
export function BotFrame({
  bot,
  machine,
  chat,
  active,
  children,
}: {
  bot: Bot;
  machine?: Machine | undefined;
  chat: ReactNode;
  active: BotTab;
  children: ReactNode;
}) {
  const paths = usePaths();
  const navigate = useNavigate();
  const open = active !== "chat";
  const inline = useSyncExternalStore(subscribe, () => wide.matches);
  const trigger = useRef<HTMLAnchorElement>(null);
  const panelId = useId();
  const tabs = useRef<HTMLElement>(null);
  const back = paths.bot(bot.id);
  const close = useCallback(() => {
    void navigate(back);
    trigger.current?.focus({ preventScroll: true });
  }, [back, navigate]);
  useEffect(() => {
    if (!open || !inline) return;
    // 顶栏里的快捷入口随面板打开而消失，键盘用户可以从当前标签接着操作。
    tabs.current
      ?.querySelector<HTMLElement>('[aria-current="page"]')
      ?.focus({ preventScroll: true });
  }, [inline, open]);
  useEffect(() => {
    if (!open || !inline) return;
    function escape(event: KeyboardEvent) {
      if (event.key !== "Escape" || event.isComposing || event.defaultPrevented) return;
      // 确认弹窗、文件预览和选择框先处理自己的 Esc。
      if (document.querySelector('[role="dialog"], [role="alertdialog"], [role="listbox"]')) return;
      close();
    }
    window.addEventListener("keydown", escape);
    return () => window.removeEventListener("keydown", escape);
  }, [close, inline, open]);

  const links = [
    { label: "例行任务", to: paths.botRoutines(bot.id), icon: "clock" },
    { label: "成果", to: paths.botDeliverables(bot.id), icon: "file" },
    { label: "设置", to: paths.botSettings(bot.id), icon: "settings" },
  ] as const;

  const panel = (
    <>
      <div className="flex h-14 shrink-0 items-center justify-between gap-2 border-b px-3">
        <nav ref={tabs} aria-label="Bot 详情" className="flex gap-0.5 rounded-full bg-muted p-0.75">
          <NavLink to={paths.botDetails(bot.id)} className={tab}>
            详情
          </NavLink>
          {links.map(({ label, to }) => (
            <NavLink key={to} to={to} className={tab}>
              {label}
            </NavLink>
          ))}
        </nav>
        <Button size="icon" variant="ghost" aria-label="关闭 Bot 详情" onClick={close}>
          <Icon name="close" />
        </Button>
      </div>
      <div
        key={active}
        className="min-h-0 flex-1 overflow-y-auto overscroll-contain p-4 wrap-anywhere"
      >
        {children}
      </div>
    </>
  );

  return (
    <div className="flex h-full">
      <div className="flex min-w-0 flex-1 flex-col">
        <header className="flex h-14 shrink-0 items-center justify-between gap-2 border-b px-4 md:px-5">
          <h1 className="min-w-0">
            <Link
              ref={trigger}
              to={open ? back : paths.botDetails(bot.id)}
              aria-expanded={open}
              aria-controls={open ? panelId : undefined}
              title={open ? "收起 Bot 详情" : "查看 Bot 详情"}
              className="-mx-2 flex min-w-0 items-center gap-3 rounded-md px-2 py-1 hover:bg-accent"
            >
              <BotAvatar id={bot.id} size={28} mood={botLook(machine, bot.running).mood} />
              <span className="min-w-0">
                <span className="flex items-center gap-1 text-title">
                  <span className="truncate">{bot.name}</span>
                  <Icon
                    name={open ? "chevron-down" : "chevron-right"}
                    className="shrink-0 text-muted-foreground"
                  />
                </span>
                <span className="block truncate text-label-sm text-muted-foreground">
                  {machine ? (
                    <>
                      {zh`在${machine.name}上`} · {machine.online ? machine.os : "离线"}
                    </>
                  ) : (
                    "没有机器"
                  )}
                </span>
              </span>
            </Link>
          </h1>
          {(!open || !inline) && (
            <nav aria-label="Bot 操作" className="flex shrink-0 items-center gap-1">
              {links.map(({ label, to, icon }) => (
                <Link
                  key={to}
                  to={to}
                  aria-label={label}
                  title={label}
                  className="inline-flex h-10 items-center justify-center gap-1.5 rounded-full px-3 text-label-md text-muted-foreground hover:bg-accent hover:text-foreground"
                >
                  <Icon name={icon} />
                  <span className="hidden sm:inline">{label}</span>
                </Link>
              ))}
            </nav>
          )}
        </header>
        <ChatCovered value={open && !inline}>{chat}</ChatCovered>
      </div>
      {open &&
        (inline ? (
          <aside
            id={panelId}
            aria-label="Bot 详情"
            className="flex w-100 shrink-0 flex-col border-l"
          >
            {panel}
          </aside>
        ) : (
          <Sheet
            open
            onOpenChange={(next) => {
              if (!next) close();
            }}
          >
            <SheetContent
              id={panelId}
              title={zh`${bot.name}的详情`}
              side="right"
              onCloseAutoFocus={(event) => {
                event.preventDefault();
                trigger.current?.focus({ preventScroll: true });
              }}
            >
              {panel}
            </SheetContent>
          </Sheet>
        ))}
    </div>
  );
}
