/**
 * 任务、机器和例行任务的状态标签。任务用词与对话、通知共用。
 * 状态永远是颜色加词，不能只有颜色。
 */
import { Badge } from "#components/ui/badge.tsx";
import type { RunStatus } from "@minibot/protocol/api";
import { RUN_STATUS_TEXT } from "#lib/chats/run-result.ts";
import { cn } from "#lib/utils.ts";

const RUN_VARIANT = {
  running: "brand",
  succeeded: "success",
  partial: "attention",
  failed: "destructive",
  cancelled: "default",
  lost: "attention",
} as const;

/** 执行中的三个跳动圆点，颜色跟随文字。`size="lg"` 用在对话里，跟随 Bot 的头像色。 */
export function WorkingDots({
  size = "sm",
  className,
}: {
  size?: "sm" | "lg";
  className?: string | undefined;
}) {
  const dot = size === "lg" ? "size-1.5" : "size-1";
  return (
    <span
      className={cn("working-dots inline-flex items-center gap-0.5", className)}
      aria-hidden="true"
    >
      <i className={cn(dot, "rounded-full bg-current")} />
      <i className={cn(dot, "rounded-full bg-current")} />
      <i className={cn(dot, "rounded-full bg-current")} />
    </span>
  );
}

/** 只知道执行状态时使用的任务标签。 */
export function RunBadge({ status }: { status: RunStatus }) {
  return (
    <Badge variant={RUN_VARIANT[status]}>
      {status === "running" ? <WorkingDots /> : <i className="size-1.5 rounded-full bg-current" />}
      {RUN_STATUS_TEXT[status]}
    </Badge>
  );
}

/** 机器的在线状态标签。 */
export function OnlineBadge({ online }: { online: boolean }) {
  return (
    <Badge variant={online ? "success" : "default"}>
      <i className="size-1.5 rounded-full bg-current" />
      {online ? "在线" : "离线"}
    </Badge>
  );
}
