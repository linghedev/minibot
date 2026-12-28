/** 输入框的成员、Bot 、指令和技能选单共用候选焦点，提及选单另按光标的位置浮在对话上。 */
import { type RefObject, useLayoutEffect, useRef } from "react";
import type { Member } from "@minibot/protocol/api";
import { availabilityText, availabilityLabels } from "#lib/account/availability.ts";
import { MemberAvatar, BotAvatar } from "#components/graphics/bot-avatar.tsx";
import { Icon } from "#components/graphics/icon.tsx";
import { cn } from "#lib/utils.ts";
import { ComposerMentionPopup } from "./composer-mention-popup.tsx";
import type { ActiveMention, skillChoices } from "./composer.logic.ts";

/** `@` 列表里的一项：一个 Bot，`detail` 是工作环境名称或状态。 */
export type MentionCandidate = { name: string; botId: string; detail: string; online: boolean };

/** 技能、Bot 和群聊全选共用选单的键盘焦点。 */
export type Suggestion =
  | ({ kind: "bot" } & MentionCandidate)
  | ({ kind: "member" } & Member)
  | { kind: "manage" }
  | { kind: "all"; names: readonly string[] }
  | ({ kind: "skill" } & ReturnType<typeof skillChoices>[number]);

/** 只在选单打开时挂载。键盘焦点保留在输入框，用候选行的 id 通知读屏。 */
export function ComposerSuggestions({
  active,
  area,
  caret,
  current,
  listId,
  matches,
  mention,
  onHighlight,
  onPick,
  value,
}: {
  active: ActiveMention;
  area: RefObject<HTMLTextAreaElement | null>;
  caret: number;
  current: number;
  listId: string;
  matches: readonly Suggestion[];
  mention: boolean;
  onHighlight: (index: number) => void;
  onPick: (choice: Suggestion) => void;
  value: string;
}) {
  const list = useRef<HTMLUListElement>(null);
  const hasFooter = matches.at(-1)?.kind === "manage";
  useLayoutEffect(() => {
    const menu = list.current;
    const option = menu?.children[current];
    if (!menu || !option) return;
    const bounds = menu.getBoundingClientRect();
    const row = option.getBoundingClientRect();
    // 固定在底部的管理入口会盖住列表末尾，键盘选中项要滚到它上方。
    const footer = hasFooter ? menu.lastElementChild : null;
    const bottom = footer && footer !== option ? footer.getBoundingClientRect().top : bounds.bottom;
    if (row.top < bounds.top) menu.scrollTop += row.top - bounds.top;
    else if (row.bottom > bottom) menu.scrollTop += row.bottom - bottom;
  }, [current, hasFooter]);
  const menu = (
    <ul
      key={active.start + ":" + active.query}
      ref={list}
      id={listId}
      role="listbox"
      aria-label={mention ? "可以 @ 的成员和 Bot" : "可用指令或技能"}
      className={cn(
        "overflow-y-auto overscroll-contain border bg-popover p-1 text-popover-foreground shadow-popover",
        mention
          ? "max-h-[min(18rem,var(--mention-room))] rounded-2xl"
          : "absolute bottom-full left-0 z-10 mb-2 max-h-64 w-96 max-w-full rounded-lg",
        !matches.length && "sr-only",
      )}
    >
      {matches.map((c, i) => {
        const detail = c.kind === "bot" ? c.detail : undefined;
        return (
          <li
            key={
              c.kind === "member"
                ? `member-${c.id}`
                : c.kind === "bot"
                  ? `bot-${c.botId}`
                  : c.kind === "skill"
                    ? `skill-${c.name}`
                    : c.kind
            }
            id={`${listId}-${i}`}
            role="option"
            aria-selected={i === current}
            title={
              c.kind === "member"
                ? availabilityText(c)
                : c.kind === "bot"
                  ? [c.name, detail].filter(Boolean).join(" · ")
                  : undefined
            }
            // 鼠标按下时保留光标，等点击才选中，触屏滚动列表时不误选。
            onMouseDown={(e) => e.preventDefault()}
            onClick={() => onPick(c)}
            onPointerMove={(e) => {
              if (e.pointerType === "mouse") onHighlight(i);
            }}
            className={cn(
              "flex min-h-10 cursor-pointer items-center gap-2.5 px-2 py-1.5",
              mention ? "rounded-xl px-3 pointer-coarse:min-h-11" : "min-h-11 rounded-sm",
              c.kind === "manage" && "sticky bottom-0 border-t bg-popover",
              i === current && "bg-selected",
            )}
          >
            {c.kind === "bot" ? (
              <>
                <BotAvatar
                  id={c.botId}
                  size={24}
                  presence={c.online ? undefined : "offline"}
                  ringClassName={i === current ? "border-selected" : "border-popover"}
                />
                <span className="min-w-0 flex-1 truncate text-label-lg">{c.name}</span>
                <span className="shrink-0 text-label-md text-muted-foreground">
                  Bot{detail && <span className="sr-only">，{detail}</span>}
                </span>
              </>
            ) : c.kind === "member" ? (
              <>
                <MemberAvatar member={c} size={24} />
                <span className="min-w-0 flex-1 truncate text-label-lg">{c.name}</span>
                <span
                  className={cn(
                    "text-label-md",
                    c.availability ? "text-attention" : "text-muted-foreground",
                  )}
                >
                  {availabilityLabels[c.availability?.status ?? "available"]}
                </span>
              </>
            ) : c.kind === "manage" ? (
              <span className="text-label-lg text-brand">我的指令 · 新建和管理</span>
            ) : c.kind === "all" ? (
              <>
                <span
                  aria-hidden="true"
                  className="grid size-6 shrink-0 place-items-center text-label-lg text-muted-foreground"
                >
                  @
                </span>
                <span className="min-w-0 flex-1 text-label-lg">所有成员</span>
                <span className="shrink-0 text-label-md text-muted-foreground">
                  {c.names.length} 个 Bot
                </span>
              </>
            ) : (
              <>
                <Icon name="skill" className="shrink-0 text-muted-foreground" />
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-label-lg">/{c.name}</span>
                  <span className="line-clamp-2 text-label-sm text-muted-foreground wrap-anywhere">
                    {c.description}
                  </span>
                </span>
                <span className="shrink-0 text-label-sm text-muted-foreground">{c.source}</span>
              </>
            )}
          </li>
        );
      })}
    </ul>
  );

  if (!mention) return menu;
  return (
    <ComposerMentionPopup area={area} start={active.start} caret={caret} value={value}>
      {menu}
      {matches.length === 0 && (
        <p
          role="status"
          className="rounded-2xl border bg-popover px-4 py-2.5 text-label-md text-muted-foreground shadow-popover"
        >
          没有匹配的成员或 Bot
        </p>
      )}
    </ComposerMentionPopup>
  );
}
