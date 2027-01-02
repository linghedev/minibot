/**
 * 对话里的小零件：气泡、居中的事件行、任务的状态行（DESIGN.md「Components」里对话相关的几条）。
 * 工具调用在同目录的 `work-log.tsx`；怎么把一串消息排成这些零件，见 `conversation.tsx`。
 */
import type { ReactNode } from "react";
import { BotAvatar } from "#components/graphics/bot-avatar.tsx";
import { Icon, type IconName } from "#components/graphics/icon.tsx";
import { RetryAction } from "./message-actions.tsx";
import type { ConversationDirectory } from "./conversation.tsx";
import { RunDetails, WorkSteps } from "./work-log.tsx";
import { RUN_STATUS_TEXT, runResult, type replyIssue } from "#lib/chats/run-result.ts";
import { type ToolPart, workDuration } from "#lib/chats/work-log.ts";
import { useExpanded } from "./session.tsx";
import { retryMode, type Message, type Part, type Run } from "@minibot/protocol/api";
import { useNow } from "#lib/use-now.ts";
import { cn } from "#lib/utils.ts";

/**
 * 气泡。`self` 是当前成员自己说的话，靠右，单聊时跟随 Bot 的头像色。
 * 代码块和表格放进气泡时用 `wide`，可以撑满整行。
 */
export function Bubble({
  self = false,
  wide = false,
  muted = false,
  children,
}: {
  self?: boolean;
  wide?: boolean;
  muted?: boolean;
  children: ReactNode;
}) {
  return (
    <div
      data-bubble={self ? "self" : "reply"}
      className={cn(
        "min-w-0 px-3.5 py-2 text-body-md wrap-anywhere",
        self ? "self-end bg-outgoing text-on-outgoing" : "bg-bubble text-foreground",
        wide ? "w-full" : "max-w-bubble",
        muted && "text-muted-foreground",
      )}
    >
      {children}
    </div>
  );
}

/** 居中的一行小字：时间分隔、例行任务触发、Bot 建好了例行任务、改动了技能或连接。 */
export function EventLine({
  icon,
  children,
}: {
  icon?: IconName | undefined;
  children: ReactNode;
}) {
  return (
    <div className="flex items-center justify-center gap-1.5 self-stretch py-1 text-center text-label-sm text-muted-foreground">
      {icon && <Icon name={icon} />}
      <span>{children}</span>
    </div>
  );
}

/**
 * 回复末尾保留执行状态和需要成员处理的结果。正常完成只在正文上方显示耗时。
 * 重试和失联时保留工作中头像的高度，避免切换状态时整列消息上下移动。
 * @param props.showDuration 正文上方没有工作时间时，耗时跟在状态后面。
 */
export function RunLine({
  botId,
  run,
  parts = [],
  showDuration = true,
}: {
  botId: string;
  run: Run;
  parts?: readonly Part[];
  showDuration?: boolean;
}) {
  const now = useNow(
    (showDuration || run.retryAt !== undefined) &&
      (run.status === "running" || run.status === "lost"),
  );
  if (run.status === "running" && run.retryAt !== undefined) {
    const seconds = Math.ceil((run.retryAt - now) / 1000);
    return (
      <span className="flex min-h-5.5 items-center px-1 text-label-md text-muted-foreground tabular-nums">
        {seconds > 0 ? `${seconds} 秒后自动重试` : "正在重试…"}
      </span>
    );
  }
  const { kind } = runResult(run.status, parts);
  if (kind === "succeeded" || kind === "failed" || kind === "partial" || kind === "cancelled")
    return null;
  const took = showDuration && workDuration(run, now);
  const label = RUN_STATUS_TEXT[kind] + (took ? ` · ${took}` : "");
  if (run.status === "running")
    return (
      <div className="flex items-center gap-2 px-1 text-label-md text-muted-foreground">
        <BotAvatar id={botId} size={22} mood="working" />
        <span>{label}</span>
      </div>
    );
  return (
    <div className="flex min-w-0 max-w-full flex-col gap-1 px-1 text-label-sm">
      <div className="flex min-h-5.5 flex-wrap items-center gap-x-2 gap-y-1 text-attention">
        <BotAvatar id={botId} size={20} mood="idle" />
        <span>
          {label}
          {kind === "lost" && "（工作环境断线，重连后更新结果）"}
        </span>
        {kind === "waiting" && (
          <button
            type="button"
            className="cursor-pointer text-brand hover:underline"
            onClick={(event) => {
              const field = event.currentTarget
                .closest("[data-message]")
                ?.querySelector<HTMLInputElement>('input[type="password"]');
              field?.scrollIntoView({ block: "center" });
              field?.focus({ preventScroll: true });
            }}
          >
            填写凭证
          </button>
        )}
      </div>
    </div>
  );
}

/** 点击原因展开原始报错和工作记录。可能产生写入的任务只提供核对记录的入口。 */
export function FailureLine({
  message,
  issue,
  steps,
  dir,
}: {
  message: Message;
  issue: NonNullable<ReturnType<typeof replyIssue>>;
  steps: readonly ToolPart[];
  dir?: ConversationDirectory | undefined;
}) {
  const { open, toggle } = useExpanded(`result:${message.run?.id ?? message.id}`);
  const mode = dir && retryMode(message, dir.meId);
  const duration =
    message.run && message.run.endedAt !== undefined
      ? workDuration(message.run, message.run.endedAt)
      : undefined;
  const repeated = issue.detail.replace(/。$/, "") === issue.title;
  const expandable = Boolean((issue.detail && !repeated) || duration || steps.length);
  const review = mode === "review" && steps.length > 0;
  return (
    <div className="flex min-w-0 max-w-full flex-col gap-1 px-1 text-label-md">
      <div className="flex min-h-7 min-w-0 flex-wrap items-center gap-x-3">
        <button
          type="button"
          className="flex min-h-7 min-w-0 max-w-full items-center gap-2 text-left text-muted-foreground enabled:cursor-pointer enabled:hover:text-foreground"
          disabled={!expandable}
          aria-expanded={expandable ? open : undefined}
          onClick={toggle}
        >
          <span
            className={cn(
              "size-1.5 shrink-0 rounded-full",
              issue.kind === "partial"
                ? "bg-attention"
                : issue.kind === "cancelled"
                  ? "bg-muted-foreground"
                  : "bg-destructive",
            )}
          />
          <span
            className={cn(
              "max-w-sm",
              !expandable || (open && repeated) ? "wrap-anywhere" : "truncate",
            )}
          >
            {issue.title}
          </span>
          {expandable && (
            <Icon className="shrink-0" name={open ? "chevron-down" : "chevron-right"} />
          )}
          {review && (
            <span className="shrink-0 font-medium text-foreground">
              {open ? "收起记录" : "查看记录"}
            </span>
          )}
        </button>
        {mode === "retry" && dir && <RetryAction message={message} dir={dir} />}
      </div>
      {open && (
        <div className="flex min-w-0 flex-col gap-1 pl-3.5 text-body-sm text-muted-foreground">
          {issue.detail && !repeated && (
            <p className="max-h-64 overflow-auto wrap-anywhere whitespace-pre-wrap">
              {issue.detail}
            </p>
          )}
          {duration && <span className="text-label-sm">用时 {duration}</span>}
          {message.run && <RunDetails run={message.run} />}
          {steps.length > 0 && <WorkSteps messageId={message.id} steps={steps} />}
        </div>
      )}
    </div>
  );
}
