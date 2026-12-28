/** 对话顶栏的搜索框。选中消息后收起结果列表，保留关键词和翻页按钮，定位交给 ChatPane。 */
import type { Bot, Member, MessageSearchPage } from "@minibot/protocol/api";
import { useRef, useState } from "react";
import { useSearchParams } from "react-router";
import { Icon } from "#components/graphics/icon.tsx";
import { Button } from "#components/ui/button.tsx";
import { Input } from "#components/ui/input.tsx";
import { MESSAGE_PARAM } from "#lib/paths.ts";
import { formatTime } from "#lib/text/format.ts";

type Hit = MessageSearchPage["items"][number];

/** 结果由当前对话提供，从新到旧排列。抵达已加载的最后一条时预取下一页。 */
export function ConversationSearchBar({
  botHeader,
  onQuery,
  items,
  members,
  bots,
  loading,
  more,
  error,
  load,
}: {
  botHeader?: boolean | undefined;
  onQuery: (q: string) => void;
  items: readonly Hit[];
  members: readonly Member[];
  bots: readonly Bot[];
  loading?: boolean;
  more?: boolean;
  error?: string | undefined;
  load?: () => void;
}) {
  const [text, setText] = useState<string>();
  const [selected, setSelected] = useState<string>();
  const [expanded, setExpanded] = useState(true);
  const trigger = useRef<HTMLButtonElement>(null);

  const [params, setParams] = useSearchParams();
  function change(value?: string) {
    setText(value);
    setSelected(undefined);
    setExpanded(true);
    onQuery(value?.trim() ?? "");
  }
  if (text === undefined)
    return (
      <Button
        ref={trigger}
        variant="ghost"
        size="icon"
        className={botHeader ? "absolute right-3" : undefined}
        aria-label="搜索此对话"
        title="搜索此对话"
        onClick={() => change("")}
      >
        <Icon name="search" />
      </Button>
    );
  const q = text.trim();
  const index = items.findIndex((hit) => hit.id === selected);
  function jump(hit: Hit | undefined) {
    if (!hit) return;
    setSelected(hit.id);
    setExpanded(false);
    const next = new URLSearchParams(params);
    next.set(MESSAGE_PARAM, hit.id);
    setParams(next, { replace: true });
    if (more && hit === items.at(-1) && !loading) load?.();
  }
  function close() {
    change();
    requestAnimationFrame(() => trigger.current?.focus());
  }
  return (
    <div
      role="search"
      aria-label="对话内搜索"
      className="absolute inset-0 z-20 flex items-center bg-background px-3"
      onKeyDown={(e) => {
        if (e.nativeEvent.isComposing) return;
        if (e.key === "Escape") {
          e.preventDefault();
          close();
        }
      }}
    >
      <div className="relative mx-auto flex w-full max-w-content items-center gap-1">
        <Input
          autoFocus
          aria-label="搜索此对话的消息"
          placeholder="搜索此对话的消息"
          value={text}
          onChange={(e) => change(e.target.value)}
          onClick={() => setExpanded(true)}
          onKeyDown={(e) => {
            if (e.nativeEvent.isComposing || e.key !== "Enter") return;
            e.preventDefault();
            jump(items[index + (e.shiftKey ? -1 : 1)]);
          }}
        />
        {items.length > 0 && (
          <button
            type="button"
            className="shrink-0 rounded-md px-1 text-label-sm text-muted-foreground tabular-nums hover:bg-accent"
            aria-label="查看搜索结果"
            aria-expanded={expanded}
            onClick={() => setExpanded(!expanded)}
          >
            {index >= 0 && `${index + 1}/`}
            {items.length}
            {more ? "+" : ""}
          </button>
        )}
        <Button
          variant="ghost"
          size="icon-sm"
          disabled={index <= 0}
          aria-label="上一条"
          title="上一条"
          onClick={() => jump(items[index - 1])}
        >
          <Icon name="chevron-down" className="rotate-180" />
        </Button>
        <Button
          variant="ghost"
          size="icon-sm"
          disabled={!items[index + 1]}
          aria-label="下一条"
          title="下一条"
          onClick={() => jump(items[index + 1])}
        >
          <Icon name="chevron-down" />
        </Button>
        <Button
          variant="ghost"
          size="icon-sm"
          aria-label="关闭搜索"
          title="关闭搜索"
          onClick={close}
        >
          <Icon name="close" />
        </Button>
        {q && (expanded || error) && (
          <div className="absolute inset-x-0 top-full mt-2 max-h-[45dvh] overflow-y-auto overscroll-contain rounded-lg border bg-card p-1 shadow-lg">
            {expanded &&
              items.map((hit) => {
                const a = hit.author;
                const name =
                  a.kind === "routine"
                    ? a.name
                    : a.kind === "member"
                      ? (members.find((m) => m.id === a.id)?.name ?? "已离开的成员")
                      : (bots.find((b) => b.id === a.id)?.name ?? "已删除的 Bot");
                const at = hit.text.toLowerCase().indexOf(q.toLowerCase());
                return (
                  <button
                    type="button"
                    key={hit.id}
                    aria-current={selected === hit.id}
                    className="block w-full rounded-md px-3 py-2 text-left hover:bg-accent aria-current:bg-selected"
                    onClick={() => jump(hit)}
                  >
                    <span className="flex items-center justify-between gap-2 text-label-sm text-muted-foreground">
                      <span className="truncate font-medium text-foreground">{name}</span>
                      <time className="shrink-0">{formatTime(hit.createdAt)}</time>
                    </span>
                    <span className="block text-body-sm wrap-anywhere">
                      {at < 0 ? (
                        hit.text
                      ) : (
                        <>
                          {hit.text.slice(0, at)}
                          <mark className="bg-transparent font-medium text-brand">
                            {hit.text.slice(at, at + q.length)}
                          </mark>
                          {hit.text.slice(at + q.length)}
                        </>
                      )}
                    </span>
                  </button>
                );
              })}
            <div
              role="status"
              className="py-2 text-center text-body-sm text-muted-foreground empty:hidden"
            >
              {loading ? (
                "正在搜索…"
              ) : error ? (
                <>
                  {error}{" "}
                  <Button variant="outline" size="sm" onClick={load}>
                    重试
                  </Button>
                </>
              ) : more ? (
                <Button variant="ghost" size="sm" onClick={load}>
                  更多结果
                </Button>
              ) : items.length === 0 ? (
                "此对话中没有匹配的消息"
              ) : null}
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
