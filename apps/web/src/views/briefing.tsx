/**
 * 侧栏「待处理」和今日简报共用一个弹窗。这里只提供原文入口，重试、填写和确认都留在原处。
 * 个人设备决定只取已有私有列表的有效数量，断线或换账号时随提供者一起消失。
 */
import { useMemo, useState, type ReactNode } from "react";
import { Link } from "react-router";
import type { Bot, Briefing, BriefingItem, BriefingRun, Chat } from "@minibot/protocol/api";
import { useDeviceApprovals } from "#components/devices/requests.tsx";
import { BotAvatar } from "#components/graphics/bot-avatar.tsx";
import { Icon } from "#components/graphics/icon.tsx";
import { BriefingTrigger } from "#components/layout/sidebar.tsx";
import { RunBadge } from "#components/status.tsx";
import { Badge } from "#components/ui/badge.tsx";
import { Button } from "#components/ui/button.tsx";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "#components/ui/dialog.tsx";
import {
  briefingChats,
  briefingHref,
  briefingTime,
  decisionCount,
  visibleBriefing,
} from "#lib/briefing/briefing.ts";
import { usePaths } from "#lib/paths.ts";
import { useNow } from "#lib/use-now.ts";
import { usageNumber } from "#views/settings/usage.logic.ts";

function summary({ succeeded, partial, failed, running, lost }: Briefing["today"]) {
  return [
    `已完成 ${succeeded}`,
    ...(partial ? [`部分完成 ${partial}`] : []),
    `执行失败 ${failed}`,
    `正在处理 ${running}`,
    ...(lost ? [`失联 ${lost}`] : []),
  ].join(" · ");
}

function state(item: BriefingItem | BriefingRun) {
  if ("status" in item && item.status !== "missed") return <RunBadge status={item.status} />;
  if (item.kind === "credential") return <Badge variant="attention">等待凭证</Badge>;
  if (item.kind === "routine") return <Badge variant="attention">错过</Badge>;
  if (item.state === "failed") return <Badge variant="attention">发送失败</Badge>;
  if (item.state === "unknown") return <Badge variant="attention">等待核对</Badge>;
  return <Badge>待确认</Badge>;
}

function Problem({ children, retry }: { children: ReactNode; retry: () => void }) {
  return (
    <div
      role="alert"
      className="flex items-center justify-between gap-2 text-body-sm text-destructive"
    >
      <span>{children}</span>
      <Button size="sm" variant="outline" onClick={retry}>
        重试
      </Button>
    </div>
  );
}

const linkStyle = "flex min-h-10 items-center gap-2 rounded-lg px-2 py-2 hover:bg-accent";

/** 对话列表和摘要分别来自外框。点击入口时刷新源状态，设计稿直接使用传入的数据。 */
export function BriefingView({
  memberId,
  chats,
  bots,
  data: sourceData,
  error,
  onRefresh,
}: {
  memberId: string;
  chats: readonly Chat[] | undefined;
  bots: readonly Bot[] | undefined;
  data: Briefing | undefined;
  error?: string | undefined;
  onRefresh?: () => void;
}) {
  const [open, setOpen] = useState(false);
  const approvals = useDeviceApprovals();
  const now = useNow(!!approvals?.requests?.length);
  const visible = useMemo(() => briefingChats(chats, memberId), [chats, memberId]);
  const decisions = decisionCount(approvals?.requests, visible, now);
  const data = useMemo(
    () => sourceData && chats && visibleBriefing(sourceData, visible),
    [sourceData, chats, visible],
  );
  const pending = data?.pending ?? [];
  const count = pending.length + decisions;
  const to = usePaths();
  const close = () => setOpen(false);
  const names = useMemo(() => new Map(bots?.map((bot) => [bot.id, bot.name])), [bots]);
  const time = useMemo(() => (open && data ? briefingTime(data) : undefined), [open, data]);
  function entry(item: BriefingItem | BriefingRun) {
    const chat = visible.get(item.chatId);
    if (!chat) return null;
    const botId = "botId" in item ? item.botId : chat.kind === "bot" ? chat.botId : undefined;
    const bot = botId && names.get(botId);
    const title =
      "name" in item
        ? item.kind === "credential"
          ? `连接「${item.name}」`
          : item.kind === "draft"
            ? `外发草稿 · ${item.name}`
            : item.name
        : (bot ?? "Bot");
    const source = ["name" in item && bot, chat.kind === "group" && chat.name, time?.(item.at)]
      .filter(Boolean)
      .join(" · ");
    return (
      <Link
        key={"kind" in item ? item.kind + ":" + item.id : item.messageId}
        to={briefingHref(item, chat, to)}
        onClick={close}
        className={linkStyle}
      >
        {botId ? <BotAvatar id={botId} size={24} /> : <Icon name="key" />}
        <span className="min-w-0 flex-1">
          <span className="block truncate text-title">{title}</span>
          <span className="block truncate text-label-sm text-muted-foreground">{source}</span>
        </span>
        {state(item)}
        <Icon name="chevron-right" className="shrink-0 text-faint-foreground" />
      </Link>
    );
  }
  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        setOpen(next);
        if (next) onRefresh?.();
      }}
    >
      <BriefingTrigger count={count} />
      {open && (
        <DialogContent className="max-h-[calc(100dvh-2rem)] grid-rows-[auto_minmax(0,1fr)]">
          <DialogHeader>
            <DialogTitle>今日简报</DialogTitle>
            <DialogDescription>{data ? `团队时区 · ${data.timezone}` : "待处理"}</DialogDescription>
          </DialogHeader>
          <div className="-mx-2 -my-1 space-y-3 overflow-y-auto overscroll-contain px-2 py-1">
            {error && onRefresh && <Problem retry={onRefresh}>简报没取到，{error}</Problem>}
            {!error && !data && (
              <p role="status" className="text-body-sm text-muted-foreground">
                正在读取
              </p>
            )}
            {data &&
              (data.activity.length ? (
                <details className="group">
                  <summary className="flex min-h-10 cursor-pointer list-none items-center justify-between gap-2 rounded-md text-body-sm tabular-nums hover:bg-accent">
                    <span>{summary(data.today)}</span>
                    <Icon
                      name="chevron-right"
                      className="shrink-0 text-muted-foreground group-open:rotate-90"
                    />
                  </summary>
                  {data.activity.map(entry)}
                </details>
              ) : (
                <p className="text-body-sm text-muted-foreground">今天还没有任务。</p>
              ))}
            {data?.usageAlerts?.map(
              ({ botId, used, monthlyTokens }) =>
                names.has(botId) && (
                  <Link key={botId} to={to.botUsage(botId)} onClick={close} className={linkStyle}>
                    <BotAvatar id={botId} size={24} />
                    <span className="min-w-0 flex-1">
                      <span className="block truncate text-title">
                        {names.get(botId)} · 本月用量提醒
                      </span>
                      <span className="block text-label-sm text-muted-foreground tabular-nums">
                        已用 {usageNumber(used)} token，提醒值 {usageNumber(monthlyTokens)}
                      </span>
                    </span>
                    <Icon name="chevron-right" className="shrink-0 text-faint-foreground" />
                  </Link>
                ),
            )}
            <section className="space-y-1 border-t pt-3">
              <h2 className="text-label-md text-muted-foreground">
                待处理{count > 0 && ` · ${count}`}
              </h2>
              {approvals?.error && (
                <Problem retry={approvals.onRetry}>设备请求没取到，{approvals.error}</Problem>
              )}
              {decisions > 0 && (
                <Link to={to.devices} onClick={close} className={linkStyle}>
                  <Icon name="machine" />
                  <span className="flex-1 text-title">设备授权</span>
                  <Badge variant="attention">{decisions} 项待确认</Badge>
                  <Icon name="chevron-right" className="shrink-0 text-faint-foreground" />
                </Link>
              )}
              {pending.map(entry)}
              {!count && data && !error && !approvals?.error && (
                <p role="status" className="py-2 text-body-sm text-muted-foreground">
                  {!approvals
                    ? "连接后可查看设备请求。"
                    : approvals.requests
                      ? "暂时没有待处理的事。"
                      : "正在读取设备请求"}
                </p>
              )}
            </section>
          </div>
        </DialogContent>
      )}
    </Dialog>
  );
}
