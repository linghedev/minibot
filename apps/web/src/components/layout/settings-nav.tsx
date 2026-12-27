/**
 * 设置分组只占主区域的一部分。宽屏常驻在表单左边，窄屏从当前分组打开同一份列表。
 * 页面传入分组，技能详情仍选中「技能」。组内跳转替换当前历史记录，后退时可以直接回到设置之前的页面。
 */
import { type ReactNode, type Ref, useEffect, useRef, useState } from "react";
import { Link, useLocation, useNavigate } from "react-router";
import { Icon, type IconName } from "#components/graphics/icon.tsx";
import { Button } from "#components/ui/button.tsx";
import { Input } from "#components/ui/input.tsx";
import { Popover, PopoverContent, PopoverTrigger } from "#components/ui/popover.tsx";
import { type SettingsSection, type TeamSection, usePaths } from "#lib/paths.ts";
import { cn } from "#lib/utils.ts";
import { useCompactNavigation } from "./layout.tsx";

type Section = SettingsSection | TeamSection;

const items: Record<Section, { label: string; icon: IconName; keywords: string }> = {
  general: { label: "通用", icon: "settings", keywords: "外观 主题 浅色 深色 通知" },
  account: { label: "账号与安全", icon: "key", keywords: "账户 修改密码" },
  models: {
    label: "模型提供方",
    icon: "board",
    keywords: "默认模型 添加 接入 API key 账号登录 provider",
  },
  team: {
    label: "团队配置",
    icon: "machine",
    keywords: "默认时区 例行任务 机器 加入密钥 文件占用",
  },
  members: { label: "成员与邀请", icon: "link", keywords: "邀请链接 重置密码 移除成员" },
  memory: { label: "团队记忆", icon: "memory", keywords: "共享记忆" },
  skills: { label: "技能", icon: "skill", keywords: "团队技能 Bot Skill" },
  connections: { label: "连接", icon: "plug", keywords: "凭证 工具 MCP" },
};

const groups: { title?: string; sections: Section[] }[] = [
  { sections: ["general", "account"] },
  { title: "团队", sections: ["models", "team", "members", "memory", "skills", "connections"] },
];

function SettingsNav({
  section,
  inputRef,
  onChoose,
}: {
  section: Section;
  inputRef?: Ref<HTMLInputElement>;
  onChoose?: () => void;
}) {
  const paths = usePaths();
  const navigate = useNavigate();
  const [query, setQuery] = useState("");
  const keyword = query.trim().toLowerCase();
  const shown = groups
    .map(({ title, sections }) => ({
      title,
      sections: sections.filter((id) => {
        const { label, keywords } = items[id];
        return [title, label, keywords].join(" ").toLowerCase().includes(keyword);
      }),
    }))
    .filter((group) => group.sections.length);
  const first = shown[0]?.sections[0];
  const target = (id: Section) =>
    id === "memory" || id === "skills" || id === "connections" ? paths.team(id) : paths.setting(id);
  function choose() {
    setQuery("");
    onChoose?.();
  }

  return (
    <nav aria-label="设置导航" className="flex min-h-0 flex-col gap-3">
      <div className="relative m-0.5 shrink-0">
        <Icon
          name="search"
          className="pointer-events-none absolute top-3 left-3 text-muted-foreground"
        />
        <Input
          ref={inputRef}
          type="search"
          className="pl-9"
          aria-label="搜索设置"
          aria-keyshortcuts="/"
          placeholder="搜索设置"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          onKeyDown={(e) => {
            if (e.nativeEvent.isComposing) return;
            if (e.key === "Escape" && query) {
              e.preventDefault();
              setQuery("");
            }
            if (e.key === "Enter" && first) {
              e.preventDefault();
              choose();
              void navigate(target(first), { replace: true });
            }
          }}
        />
        {!query && (
          <kbd className="pointer-events-none absolute top-1/2 right-3 hidden size-5 -translate-y-1/2 place-items-center rounded-sm bg-muted font-mono text-label-sm text-muted-foreground md:grid">
            /
          </kbd>
        )}
      </div>
      <div className="min-h-0 space-y-3 overflow-y-auto overscroll-contain">
        {shown.map(({ title, sections }) => (
          <div key={title ?? "个人"} className="space-y-0.5">
            {title && (
              <p className="border-t px-3 pt-4 pb-1.5 text-label-sm font-medium text-muted-foreground">
                {title}
              </p>
            )}
            {sections.map((id) => (
              <Link
                key={id}
                to={target(id)}
                replace
                onClick={choose}
                aria-current={section === id ? "page" : undefined}
                className={cn(
                  "flex min-h-10 items-center gap-2.5 rounded-md px-3 py-2 text-label-lg -outline-offset-2",
                  section === id
                    ? "bg-accent font-semibold text-foreground"
                    : "text-muted-foreground hover:bg-muted hover:text-foreground",
                )}
              >
                <Icon name={items[id].icon} />
                {items[id].label}
              </Link>
            ))}
          </div>
        ))}
        {!first && (
          <p role="status" className="px-3 text-body-sm text-muted-foreground">
            没有匹配的设置
          </p>
        )}
      </div>
    </nav>
  );
}

function SettingsHeader({ section }: { section: Section }) {
  const { open, setOpen, trigger } = useCompactNavigation();
  const input = useRef<HTMLInputElement>(null);
  const touchOpen = useRef(false);
  const active = items[section];
  useEffect(() => {
    function search(event: KeyboardEvent) {
      if (
        event.key !== "/" ||
        event.metaKey ||
        event.ctrlKey ||
        event.altKey ||
        event.isComposing ||
        event.defaultPrevented
      )
        return;
      if (
        document.querySelector(
          '[role="dialog"],[role="alertdialog"],[role="menu"],[role="listbox"]',
        )
      )
        return;
      if (
        event.target instanceof HTMLElement &&
        event.target.closest('input, textarea, [contenteditable="true"]')
      )
        return;
      event.preventDefault();
      if (input.current?.offsetWidth) input.current.focus();
      else setOpen(true);
    }
    window.addEventListener("keydown", search);
    return () => window.removeEventListener("keydown", search);
  }, [setOpen]);

  return (
    <header className="flex items-center justify-between gap-3 @4xl:sticky @4xl:top-6 @4xl:max-h-[calc(100dvh-3rem)] @4xl:flex-col @4xl:items-stretch">
      <h1 className="flex min-h-9 items-center text-headline-lg @4xl:px-3">设置</h1>
      <div className="hidden min-h-0 @4xl:flex @4xl:flex-col">
        <SettingsNav section={section} inputRef={input} />
      </div>
      <Popover open={open} onOpenChange={setOpen}>
        <PopoverTrigger asChild>
          <Button
            ref={trigger}
            variant="outline"
            aria-label={`切换设置分组，当前为${active.label}`}
            className="h-10 gap-2 @4xl:hidden"
            onPointerDown={(event) => {
              touchOpen.current = !open && event.pointerType === "touch";
            }}
          >
            <Icon name={active.icon} />
            {active.label}
            <Icon name="chevron-down" className="text-muted-foreground" />
          </Button>
        </PopoverTrigger>
        <PopoverContent
          aria-label="切换设置分组"
          collisionPadding={12}
          className="flex max-h-(--radix-popover-content-available-height) w-64 flex-col p-2"
          onOpenAutoFocus={(event) => {
            // 手指点开时不弹软键盘，触屏设备用键盘打开时仍聚焦搜索框。
            if (touchOpen.current) event.preventDefault();
            touchOpen.current = false;
          }}
        >
          <SettingsNav section={section} onChoose={() => setOpen(false)} />
        </PopoverContent>
      </Popover>
    </header>
  );
}

/** 切换分组和技能详情时从顶部显示。选择同一页内的提供方只改查询参数，保留页面位置。 */
export function SettingsContent({ section, children }: { section: Section; children: ReactNode }) {
  const { pathname } = useLocation();
  return (
    <div key={pathname} data-action-owner className="h-full overflow-y-auto">
      <div className="@container/settings mx-auto max-w-page p-4 md:p-6">
        <div className="grid grid-cols-1 items-start gap-5 @4xl:grid-cols-[12rem_minmax(0,1fr)] @4xl:gap-8">
          <SettingsHeader section={section} />
          <div className="flex min-w-0 flex-col gap-8">{children}</div>
        </div>
      </div>
    </div>
  );
}
