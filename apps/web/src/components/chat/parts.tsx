/**
 * 对话里的小零件：气泡、居中的事件行、任务的状态行（DESIGN.md「Components」里对话相关的几条）。
 * 工具调用在同目录的 `work-log.tsx`；怎么把一串消息排成这些零件，见 `conversation.tsx`。
 */
import type { ReactNode } from "react";
import { BotAvatar } from "#components/graphics/bot-avatar.tsx";
import { Icon, type IconName } from "#components/graphics/icon.tsx";
import { RUN_STATUS_TEXT, runResult } from "#lib/chats/run-result.ts";
import { workDuration } from "#lib/chats/work-log.ts";
import { useExpanded } from "./session.tsx";
import { Button } from "#components/ui/button.tsx";
import type { Part, Run } from "@minibot/protocol/api";
import { useAction } from "#lib/use-action.ts";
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
 * @param props.showDuration 正文上方没有工作时间时，耗时跟在状态后面。
 * @param props.onStop 返回 Promise 时等待完成再启用按钮，失败原因写在旁边。最终状态从 `/ws` 获取。
 */
export function RunLine({
  botId,
  run,
  parts = [],
  showDuration = true,
  onStop,
}: {
  botId: string;
  run: Run;
  parts?: readonly Part[];
  showDuration?: boolean;
  onStop?: () => Promise<unknown> | void;
}) {
  const now = useNow(showDuration && (run.status === "running" || run.status === "lost"));
  const { open, toggle } = useExpanded(`result:${run.id}`);
  const stop = useAction(() => onStop?.());
  const { kind, detail } = runResult(run.status, parts);
  if (kind === "succeeded") return null;
  const took = showDuration && workDuration(run, now);
  const label = RUN_STATUS_TEXT[kind] + (took ? ` · ${took}` : "");
  if (run.status === "running")
    return (
      <div className="flex flex-wrap items-center gap-2 px-1 text-label-md text-muted-foreground">
        <BotAvatar id={botId} size={22} mood="working" />
        <span>{label}</span>
        {onStop && (
          <Button
            variant="outline"
            size="sm"
            disabled={stop.pending}
            onClick={() => void stop.run()}
          >
            {stop.pending ? "正在停止" : "停止"}
          </Button>
        )}
        {stop.error && (
          <span role="alert" className="text-label-sm text-destructive">
            没停下来：{stop.error}
          </span>
        )}
      </div>
    );
  return (
    <div className="flex min-w-0 max-w-full flex-col gap-1 px-1 text-label-sm">
      <div
        className={cn(
          "flex flex-wrap items-center gap-x-2 gap-y-1",
          kind === "failed"
            ? "text-destructive"
            : kind === "lost" || kind === "waiting" || kind === "partial"
              ? "text-attention"
              : "text-muted-foreground",
        )}
      >
        <BotAvatar id={botId} size={20} mood={kind === "failed" ? "sad" : "idle"} />
        <span>
          {label}
          {kind === "lost" && "（机器断线，重连后更新结果）"}
        </span>
        {detail && (
          <button
            type="button"
            aria-expanded={open}
            onClick={toggle}
            className="inline-flex cursor-pointer items-center gap-1 text-muted-foreground hover:text-foreground"
          >
            {open ? "收起" : kind === "partial" ? "查看详情" : "查看原因"}
            <Icon name={open ? "chevron-down" : "chevron-right"} />
          </button>
        )}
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
      {open && detail && (
        <p className="max-h-64 overflow-auto pl-7 text-body-sm wrap-anywhere whitespace-pre-wrap text-muted-foreground">
          {detail}
        </p>
      )}
    </div>
  );
}
