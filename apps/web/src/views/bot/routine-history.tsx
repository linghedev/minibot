/**
 * Bot 面板里的执行记录。只用页面传入的历史和操作，按发生记录跳回触发消息或具体回复。
 * 即使任务定义已删除，历史也可以独立展示原名称、指令和执行时间。
 */
import type { Bot, RoutineOccurrence } from "@minibot/protocol/api";
import { Link } from "react-router";
import { Icon } from "#components/graphics/icon.tsx";
import { RunBadge } from "#components/status.tsx";
import { Badge } from "#components/ui/badge.tsx";
import { Button } from "#components/ui/button.tsx";
import { Card, CardHeader, CardTitle } from "#components/ui/card.tsx";
import { workspaceProblem } from "#lib/bots/workspace.ts";
import { usePaths } from "#lib/paths.ts";
import { useAction } from "#lib/use-action.ts";
import { historyTime, steerSummary } from "./routine-history.logic.ts";

const TRIGGER = { schedule: "定时", manual: "手动", webhook: "webhook", makeup: "补跑" };

function RecordCard({
  bot,
  item,
  onMakeup,
}: {
  bot: Bot;
  item: RoutineOccurrence;
  onMakeup: ((id: string) => Promise<unknown> | void) | undefined;
}) {
  const paths = usePaths();
  const makeup = useAction(() => onMakeup?.(item.id));
  const { zone, format } = historyTime(item.timezone);
  const messageLink = (id: string) =>
    item.chatId === bot.chatId ? paths.botMessage(bot.id, id) : paths.chatMessage(item.chatId, id);
  const missed = item.status === "missed";
  const blocked = item.makeupBlocked ?? workspaceProblem(bot);
  const canMakeup = missed && !blocked && !!onMakeup;
  return (
    <Card>
      <CardHeader>
        <CardTitle className="min-w-0 flex-1 wrap-anywhere">{item.name}</CardTitle>
        {item.status === "missed" || item.status === "interrupted" ? (
          <Badge variant={item.status === "missed" ? "attention" : "destructive"}>
            <i className="size-1.5 rounded-full bg-current" />
            {item.status === "missed" ? "错过" : "已中断"}
          </Badge>
        ) : (
          <RunBadge status={item.status} />
        )}
      </CardHeader>
      <div className="flex flex-col gap-1 text-label-md wrap-anywhere text-muted-foreground tabular-nums">
        <span>
          {TRIGGER[item.via]} · {zone}
        </span>
        {item.scheduledAt !== undefined && (
          <span>
            {item.missedThrough === undefined ? "计划" : "首次错过"} {format(item.scheduledAt)}
          </span>
        )}
        {item.missedThrough !== undefined && <span>末次错过 {format(item.missedThrough)}</span>}
        {item.startedAt !== undefined && <span>开始 {format(item.startedAt)}</span>}
        {item.endedAt !== undefined && <span>结束 {format(item.endedAt)}</span>}
      </div>
      {item.reason && <p className="text-body-sm wrap-anywhere">{item.reason}</p>}
      {item.steers?.map((steer) => (
        <div
          key={steer.botId}
          className="flex flex-wrap items-center gap-2 text-label-md wrap-anywhere text-muted-foreground"
        >
          <span>{steerSummary(steer)}</span>
          {steer.replyId && (
            <Button variant="ghost" size="sm" asChild>
              <Link to={messageLink(steer.replyId)}>查看原任务</Link>
            </Button>
          )}
        </div>
      ))}
      <details className="group/record text-label-md text-muted-foreground">
        <summary className="flex min-h-7 w-fit cursor-pointer list-none items-center gap-1 hover:text-foreground pointer-coarse:min-h-10 [&::-webkit-details-marker]:hidden">
          <Icon name="chevron-right" className="shrink-0 group-open/record:rotate-90" />
          查看指令
        </summary>
        <p className="mt-1 text-body-sm wrap-anywhere whitespace-pre-wrap text-foreground">
          {item.instruction}
        </p>
        {item.fireId && (
          <p className="mt-2 text-label-sm wrap-anywhere">
            触发编号 <span className="font-mono">{item.fireId}</span>
          </p>
        )}
      </details>
      {missed && blocked && <p className="text-label-md text-attention">{blocked}</p>}
      {(item.messageId || item.replyIds.length > 0 || canMakeup) && (
        <div className="flex flex-wrap items-center gap-2">
          {item.messageId && (
            <Button variant="outline" size="sm" asChild>
              <Link to={messageLink(item.messageId)}>查看原文</Link>
            </Button>
          )}
          {item.replyIds.map((id, index) => (
            <Button key={id} variant="ghost" size="sm" asChild>
              <Link to={messageLink(id)}>
                {item.replyIds.length > 1 ? `回复 ${index + 1}` : "查看回复"}
              </Link>
            </Button>
          ))}
          {canMakeup && (
            <Button
              variant="outline"
              size="sm"
              disabled={makeup.pending || makeup.done}
              onClick={() => void makeup.run()}
            >
              {makeup.pending ? "正在补跑" : makeup.done ? "已领取" : "补跑一次"}
            </Button>
          )}
        </div>
      )}
      {makeup.error && (
        <p role="alert" className="text-label-md text-destructive">
          {makeup.error}
        </p>
      )}
    </Card>
  );
}

/** 页面控制筛选和翻页，查看较早的记录时保留已加载的内容和操作结果。 */
export function RoutineHistoryView({
  bot,
  items,
  error,
  filtered,
  loadingMore,
  hasMore,
  onBack,
  onAll,
  onMore,
  onRetry,
  onMakeup,
}: {
  bot: Bot;
  items: readonly RoutineOccurrence[] | undefined;
  error?: string | undefined;
  filtered: boolean;
  loadingMore?: boolean;
  hasMore?: boolean;
  onBack: () => void;
  onAll: () => void;
  onMore?: () => void;
  onRetry?: () => void;
  onMakeup?: (id: string) => Promise<unknown> | void;
}) {
  return (
    <section aria-label="执行记录" className="flex min-w-0 flex-col gap-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <Button variant="ghost" size="sm" onClick={onBack}>
          <Icon name="chevron-right" className="rotate-180" />
          例行任务
        </Button>
        {filtered ? (
          <Button variant="outline" size="sm" onClick={onAll}>
            全部记录
          </Button>
        ) : (
          <h2 className="text-title">全部执行记录</h2>
        )}
      </div>
      {!items && !error && (
        <p role="status" className="text-body-sm text-muted-foreground">
          正在读取执行记录
        </p>
      )}
      {items?.length === 0 && !error && (
        <p className="text-body-sm text-muted-foreground">还没有执行记录</p>
      )}
      {items?.map((item) => (
        <RecordCard key={item.id} bot={bot} item={item} onMakeup={onMakeup} />
      ))}
      {error && (
        <div
          role="alert"
          className="flex flex-wrap items-center gap-2 text-label-md text-destructive"
        >
          {error}
          <Button variant="outline" size="sm" onClick={onRetry}>
            重试
          </Button>
        </div>
      )}
      {hasMore && !error && (
        <Button variant="outline" className="self-center" onClick={onMore} disabled={loadingMore}>
          {loadingMore ? "正在读取" : "查看更早的记录"}
        </Button>
      )}
    </section>
  );
}
