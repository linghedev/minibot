/**
 * 对话旁的工作区统一管理分栏、标签和窄屏抽屉。调用方提供标题、操作和内容。
 * 切换和放大时保留已打开的页面，避免重置表单或重复执行应用的启动请求。
 */
import { type ReactNode, useLayoutEffect, useRef, useState } from "react";
import { Icon } from "#components/graphics/icon.tsx";
import { Button } from "#components/ui/button.tsx";
import { cn } from "#lib/utils.ts";
import { splitWidth } from "./workspace.logic.ts";

/** 工具栏只显示当前页的操作。引用时只读取当前内容区中成员选中的文字。 */
export type WorkspacePage = {
  key: string;
  title: string;
  heading?: string;
  body: ReactNode;
  actions?: ReactNode;
  quote?: ((text: string) => void) | undefined;
};

/** 窄屏以实际容器宽度判断，左侧导航和 Bot 详情都可能占用空间。 */
export function useWorkspaceLayout() {
  const host = useRef<HTMLDivElement>(null);
  const [width, resize] = useState(0);
  const [expanded, expand] = useState(false);
  useLayoutEffect(() => {
    const observer = new ResizeObserver(([entry]) => {
      if (entry) resize(entry.contentRect.width);
    });
    observer.observe(host.current!);
    return () => observer.disconnect();
  }, []);
  return { host, width, wide: width >= 840, expanded, expand };
}

function PageTitle({
  page,
  active,
  onSwitch,
  onClose,
}: {
  page: WorkspacePage;
  active: boolean;
  onSwitch: () => void;
  onClose: () => void;
}) {
  const tab = useRef<HTMLButtonElement>(null);
  useLayoutEffect(() => {
    if (active) tab.current?.scrollIntoView({ block: "nearest", inline: "nearest" });
  }, [active]);
  return (
    <div
      data-action-owner
      className={cn(
        "flex shrink-0 items-center gap-1 border-b-2 pl-2",
        active ? "border-brand text-foreground" : "border-transparent text-muted-foreground",
      )}
    >
      <button
        ref={tab}
        type="button"
        title={page.title}
        aria-pressed={active}
        onClick={onSwitch}
        className="h-10 max-w-44 cursor-pointer truncate text-label-md hover:text-foreground"
      >
        {page.title}
      </button>
      <Button
        variant="ghost"
        size="icon-sm"
        className="max-md:h-10 max-md:w-9"
        aria-label={"关闭 " + page.title}
        data-on-hover={active ? undefined : ""}
        onClick={onClose}
      >
        <Icon name="close" />
      </Button>
    </div>
  );
}

function PageStrip({ children }: { children: ReactNode }) {
  const list = useRef<HTMLDivElement>(null);
  const [overflow, setOverflow] = useState(false);
  useLayoutEffect(() => {
    const rail = list.current!;
    const titles = rail.firstElementChild!;
    const observer = new ResizeObserver(() => {
      // 两个箭头合计占 56px，比较整行避免按钮的出现与消失反复改变判断。
      setOverflow(titles.scrollWidth > rail.parentElement!.clientWidth);
      rail
        .querySelector('[aria-pressed="true"]')
        ?.scrollIntoView({ block: "nearest", inline: "nearest" });
    });
    observer.observe(rail);
    observer.observe(titles);
    return () => observer.disconnect();
  }, []);
  function scroll(direction: number) {
    const rail = list.current!;
    rail.scrollBy({ left: Math.max(72, rail.clientWidth * 0.8) * direction });
  }
  return (
    <nav aria-label="工作区内容" className="flex min-w-0 flex-1 items-center">
      {overflow && (
        <Button variant="ghost" size="icon-sm" aria-label="向左查看标签" onClick={() => scroll(-1)}>
          <Icon name="chevron-right" className="rotate-180" />
        </Button>
      )}
      <div ref={list} className="min-w-0 flex-1 overflow-x-auto">
        <div className="flex w-max items-center gap-1">{children}</div>
      </div>
      {overflow && (
        <Button variant="ghost" size="icon-sm" aria-label="向右查看标签" onClick={() => scroll(1)}>
          <Icon name="chevron-right" />
        </Button>
      )}
    </nav>
  );
}

function excerpt(body: HTMLElement | null) {
  const selection = window.getSelection();
  if (!body || !selection?.rangeCount || selection.isCollapsed) return "";
  const range = selection.getRangeAt(0);
  return body.contains(range.commonAncestorContainer) ? selection.toString().trim() : "";
}

function showSurface(el: HTMLDialogElement | null) {
  if (!el) return;
  // 保留同一个 DOM 节点，跨过分栏宽度或转屏时 iframe 不会重新加载。
  // 平板和桌面继续显示侧栏与 Bot 详情，手机用浏览器的模态焦点和返回操作。
  const phone = matchMedia("(width < 48rem)");
  const sync = () => {
    el.close();
    if (phone.matches) el.showModal();
    else el.open = true;
  };
  sync();
  phone.addEventListener("change", sync);
  return () => {
    phone.removeEventListener("change", sync);
    el.close();
  };
}

/** 关闭整个工作区会卸载所有内容。切换、调整宽度和还原不会卸载对话。 */
export function Workspace({
  layout,
  children,
  pages,
  active,
  quoteDisabled,
  onSwitch,
  onClose,
  onDismiss,
}: {
  layout: ReturnType<typeof useWorkspaceLayout>;
  children: ReactNode;
  pages: readonly WorkspacePage[];
  active: string | undefined;
  quoteDisabled: boolean;
  onSwitch: (key: string) => void;
  onClose: (key: string) => void;
  onDismiss: () => void;
}) {
  const { host, width, wide, expanded, expand } = layout;
  const [percent, setPercent] = useState(56);
  const body = useRef<HTMLDivElement>(null);
  const page = pages.find((item) => item.key === active);
  const size = splitWidth(width, percent);
  const change = (value: number) =>
    setPercent((splitWidth(width, (value * 100) / width) * 100) / width);
  const panel = page && (
    <>
      <header
        className={cn(
          "flex min-h-12 shrink-0 items-center gap-1 border-b bg-card px-2",
          pages.length > 1 && "@max-lg:flex-wrap @max-lg:gap-y-0 @max-lg:[&_nav]:basis-full",
        )}
      >
        {pages.length === 1 ? (
          <h2 className="min-w-0 flex-1 truncate pl-2 text-title" title={page.title}>
            {page.heading ?? page.title}
          </h2>
        ) : (
          <PageStrip>
            {pages.map((item) => (
              <PageTitle
                key={item.key}
                page={item}
                active={item.key === active}
                onSwitch={() => onSwitch(item.key)}
                onClose={() => onClose(item.key)}
              />
            ))}
          </PageStrip>
        )}
        <div className="ml-auto flex max-w-full shrink-0 items-center gap-1" key={page.key}>
          {page.actions}
          {page.quote && (
            <Button
              variant="ghost"
              size="sm"
              className="max-md:h-10"
              disabled={quoteDisabled}
              title="引用到对话，选中文字可一起带入"
              onMouseDown={(event) => event.preventDefault()}
              onClick={() => page.quote?.(excerpt(body.current))}
            >
              引用
            </Button>
          )}
          {wide && (
            <Button size="sm" variant="ghost" onClick={() => expand(!expanded)}>
              {expanded ? "还原" : "放大"}
            </Button>
          )}
          <Button size="icon" variant="ghost" aria-label="关闭工作区" onClick={onDismiss}>
            <Icon name="close" />
          </Button>
        </div>
      </header>
      {pages.map((item) => (
        <section
          key={item.key}
          ref={item.key === active ? body : undefined}
          aria-label={item.title}
          className={cn("min-h-0 min-w-0 flex-1 flex-col", item.key === active ? "flex" : "hidden")}
        >
          {item.body}
        </section>
      ))}
    </>
  );
  return (
    <div ref={host} className="flex min-h-0 min-w-0 flex-1">
      <div
        className={cn(
          "min-h-0 min-w-0 flex-1 flex-col",
          page && (!wide || expanded) ? "hidden" : "flex",
        )}
      >
        {children}
      </div>
      {panel && (
        <aside
          aria-label="工作区"
          style={{ width: !wide || expanded ? "100%" : size }}
          className={cn(
            "relative flex min-h-0 shrink-0 flex-col bg-background",
            wide && "border-l",
          )}
        >
          {wide && !expanded && (
            <div
              role="separator"
              tabIndex={0}
              aria-label="调整工作区宽度"
              aria-orientation="vertical"
              aria-valuemin={400}
              aria-valuemax={Math.floor(width - 360)}
              aria-valuenow={Math.round(size)}
              className="absolute inset-y-0 -left-1 z-10 w-2 cursor-col-resize touch-none hover:bg-brand/20 focus-visible:bg-brand/20"
              onPointerDown={(event) => {
                if (event.button === 0) event.currentTarget.setPointerCapture(event.pointerId);
              }}
              onPointerMove={(event) => {
                if (event.currentTarget.hasPointerCapture(event.pointerId))
                  change(host.current!.getBoundingClientRect().right - event.clientX);
              }}
              onDoubleClick={() => setPercent(56)}
              onKeyDown={(event) => {
                if (event.key === "ArrowRight") change(size - 32);
                else if (event.key === "ArrowLeft") change(size + 32);
                else if (event.key === "Home") change(400);
                else if (event.key === "End") change(width - 360);
                else return;
                event.preventDefault();
              }}
            />
          )}
          <dialog
            ref={showSurface}
            aria-label="工作区"
            className="@container static m-0 flex min-h-0 w-full max-w-none flex-1 flex-col border-0 bg-background p-0 text-foreground open:max-h-none max-md:fixed max-md:inset-0 max-md:h-dvh"
            onCancel={(event) => {
              event.preventDefault();
              onDismiss();
            }}
            onKeyDown={(event) => {
              if (
                event.key === "Escape" &&
                !event.nativeEvent.isComposing &&
                !event.defaultPrevented
              ) {
                event.preventDefault();
                onDismiss();
              }
            }}
          >
            {panel}
          </dialog>
        </aside>
      )}
    </div>
  );
}
