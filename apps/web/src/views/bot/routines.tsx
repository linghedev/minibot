/**
 * Bot 页的「例行任务」标签（PRD R-7、P-4）：这个 Bot 名下的定时与 webhook。
 * 成员只能启用、停用、立即触发、删除，不能新建和修改；要改，到「对话」里让 Bot 用 routine 工具改。
 */
import { useState } from "react";
import { Link } from "react-router";
import { CopyField } from "#components/copy-field.tsx";
import { Icon } from "#components/graphics/icon.tsx";
import { StartActions } from "#components/chat/start-actions.tsx";
import { EmptyState } from "#components/layout/layout.tsx";
import { InlineText } from "#components/markdown.tsx";
import { RunBadge } from "#components/status.tsx";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogTitle,
} from "#components/ui/alert-dialog.tsx";
import { Badge } from "#components/ui/badge.tsx";
import { Button } from "#components/ui/button.tsx";
import { Card, CardHeader, CardTitle } from "#components/ui/card.tsx";
import { Switch } from "#components/ui/switch.tsx";
import { formatTime } from "#lib/text/format.ts";
import type { Bot, Routine } from "@minibot/protocol/api";
import { workspaceProblem } from "#lib/bots/workspace.ts";
import { DEVICE_TRIGGER } from "#lib/devices/devices.ts";
import { usePaths } from "#lib/paths.ts";
import { useAction } from "#lib/use-action.ts";
import { cn } from "#lib/utils.ts";

import { scheduleText } from "#lib/routines/routines.ts";
import { watchSummary } from "./routine-history.logic.ts";

const DEVICE_DEPENDENCY = {
  authorized: { label: "已授权", variant: "success" },
  offline: { label: "设备离线", variant: "default" },
  missing: { label: "缺少授权", variant: "attention" },
  unknown: { label: "结果未知", variant: "attention" },
} as const;

function RoutineDevices({ devices }: { devices: NonNullable<Routine["devices"]> }) {
  const rows = new Map(
    devices.map((device) => [
      JSON.stringify([device.name ?? null, device.via, device.status]),
      device,
    ]),
  );
  return (
    <ul aria-label="设备状态" className="flex flex-col gap-1.5 text-label-sm text-muted-foreground">
      {[...rows].map(([key, device]) => {
        const status = DEVICE_DEPENDENCY[device.status];
        return (
          <li key={key} className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1">
            <Icon name="machine" className="shrink-0" />
            <span className="min-w-0 wrap-anywhere">
              {device.name ?? "设备"} · {DEVICE_TRIGGER[device.via]}
            </span>
            <Badge variant={status.variant}>{status.label}</Badge>
          </li>
        );
      })}
    </ul>
  );
}

function RoutineCard({
  routine,
  workspaceBlocked,
  chatName,
  mentions,
  now,
  onToggle,
  onTrigger,
  onHistory,
  onDelete,
}: {
  routine: Routine;
  workspaceBlocked: boolean;
  chatName: string;
  mentions: ReadonlySet<string>;
  now: number;
  onToggle: (enabled: boolean) => Promise<unknown> | void;
  onTrigger: () => Promise<"quiet" | void> | void;
  onHistory: () => void;
  onDelete: () => Promise<unknown> | void;
}) {
  const [confirming, setConfirming] = useState(false);
  const toggle = useAction(onToggle);
  const [quiet, setQuiet] = useState(false);
  const trigger = useAction(async () => setQuiet((await onTrigger()) === "quiet"));
  const action = routine.missedOnce
    ? trigger.pending
      ? "正在补跑"
      : "补跑一次"
    : routine.watch
      ? trigger.pending
        ? "正在检查"
        : "立即检查"
      : trigger.pending
        ? "正在触发"
        : "立即触发";
  const remove = useAction(onDelete);
  const error = toggle.error ?? trigger.error;
  const dim = !routine.enabled && "opacity-55";
  return (
    <Card>
      <CardHeader>
        {/* DESIGN.md「卡片」：启用时定时的是时钟、只有 webhook 的是链接，用 success 色；停用时换成暂停图标、灰色。
            两种触发方式都有时显示时钟，webhook 由旁边的小标签表示。 */}
        <Icon
          name={!routine.enabled ? "pause" : routine.schedule ? "clock" : "link"}
          className={cn(
            "shrink-0",
            routine.enabled ? "text-success" : "text-muted-foreground",
            dim,
          )}
        />
        <CardTitle className={cn("min-w-0 wrap-anywhere", dim)}>{routine.name}</CardTitle>
        {routine.schedule && (
          <Badge variant="outline" className={cn(dim)}>
            {routine.schedule.kind === "once" ? "一次性" : "定时"}
          </Badge>
        )}
        {routine.webhook && (
          <Badge variant="outline" className={cn(dim)}>
            webhook
          </Badge>
        )}
        {routine.missedOnce && !routine.webhook ? (
          <span className="ml-auto text-label-md text-muted-foreground">
            {routine.missedOnce.claimed ? "已补跑" : "已错过"}
          </span>
        ) : (
          <label className="ml-auto flex items-center gap-2 text-label-md text-muted-foreground">
            {routine.enabled ? (routine.watch ? "正在监控" : "已启用") : "已停用"}
            <Switch
              checked={routine.enabled}
              disabled={toggle.pending}
              onCheckedChange={(enabled) => void toggle.run(enabled)}
            />
          </label>
        )}
      </CardHeader>
      <div className={cn("flex flex-col gap-3", dim)}>
        <p className="text-body-sm whitespace-pre-wrap">
          <InlineText text={routine.instruction} mentions={mentions} />
        </p>
        {routine.webhook && <CopyField value={routine.webhook} label="复制链接" />}
        {routine.watch && (
          <p className="text-label-md wrap-anywhere text-muted-foreground">
            {watchSummary(routine.watch)}
            {routine.enabled && (
              <span className="mt-1 block">
                {routine.watchState?.baselineAt === undefined
                  ? "等待首次成功检查建立基准"
                  : `已建立基准 · ${formatTime(routine.watchState.baselineAt, now)}`}
                {routine.watchState?.failed && (
                  <span className="text-attention"> · 上次检查失败</span>
                )}
              </span>
            )}
          </p>
        )}
        <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-label-sm text-muted-foreground">
          {scheduleText(routine) && <span className="font-mono">{scheduleText(routine)}</span>}
          <span>发到{chatName}</span>
          {routine.enabled && !workspaceBlocked && routine.nextAt && (
            <span>下次：{formatTime(routine.nextAt, now)}</span>
          )}
          {routine.lastAt && (
            <span className="flex items-center gap-1.5">
              上次：{formatTime(routine.lastAt, now)}
              {routine.lastStatus && <RunBadge status={routine.lastStatus} />}
            </span>
          )}
          <span>累计 {routine.count} 次</span>
        </div>
      </div>
      {routine.devices && routine.devices.length > 0 && (
        <RoutineDevices devices={routine.devices} />
      )}
      <div className="flex flex-wrap items-center gap-2">
        {!routine.missedOnce?.claimed && (
          <Button
            variant="outline"
            size="sm"
            disabled={
              trigger.pending ||
              workspaceBlocked ||
              (!!routine.watch && !routine.enabled) ||
              (!!routine.missedOnce && trigger.done)
            }
            onClick={() => void trigger.run()}
          >
            {action}
          </Button>
        )}
        <Button variant="ghost" size="sm" onClick={onHistory}>
          执行记录
        </Button>
        <Button variant="destructive" size="sm" onClick={() => setConfirming(true)}>
          删除
        </Button>
        {trigger.done && quiet && routine.watch && routine.enabled && (
          <span role="status" className="text-label-sm text-muted-foreground">
            已检查，本次没有提醒
          </span>
        )}
        {error && (
          <span role="alert" className="text-label-sm text-destructive">
            {error}
          </span>
        )}
      </div>
      <AlertDialog
        open={confirming}
        onOpenChange={(open) => {
          setConfirming(open);
          remove.reset();
        }}
      >
        <AlertDialogContent>
          <AlertDialogTitle>删除例行任务「{routine.name}」？</AlertDialogTitle>
          <AlertDialogDescription>
            删除后不会再触发
            {routine.webhook ? "，webhook 链接也会失效，调用它的系统会收到 404" : ""}
            。已经发出的消息和执行记录不受影响。
          </AlertDialogDescription>
          {remove.error && (
            <p role="alert" className="text-label-sm text-destructive">
              没有删除：{remove.error}
            </p>
          )}
          <AlertDialogFooter>
            <AlertDialogCancel>取消</AlertDialogCancel>
            <AlertDialogAction
              disabled={remove.pending}
              onClick={(e) => {
                // 等删除有了结果再关：失败时原因要显示在这个弹窗里。成功后这张卡片随列表一起消失。
                e.preventDefault();
                void remove.run();
              }}
            >
              删除
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </Card>
  );
}

/**
 * @param props.chatName 例行任务发到哪个对话，例如自己的对话或群聊「读书会」
 * @param props.mentions 指令里哪些 `@名称` 要高亮
 * @param props.onToggle 启用或停用。三个操作返回 Promise 时，等待期间按钮不可点，失败的原因写在卡片里
 * @param props.onTrigger 立即触发并跳到目标对话，监控检查未发消息时返回 quiet，留在原处
 * @param props.onHistory 传编号查看单个任务，不传则包含已删除任务的历史
 */
export function BotRoutinesView({
  bot,
  routines,
  chatName,
  mentions,
  now,
  onToggle,
  onTrigger,
  onHistory,
  onDelete,
}: {
  bot: Bot;
  routines: readonly Routine[];
  chatName: (chatId: string) => string;
  mentions: ReadonlySet<string>;
  now: number;
  onToggle: (routineId: string, enabled: boolean) => Promise<unknown> | void;
  onTrigger: (routineId: string) => Promise<"quiet" | void> | void;
  onHistory: (routineId?: string) => void;
  onDelete: (routineId: string) => Promise<unknown> | void;
}) {
  const paths = usePaths();
  const blocked = workspaceProblem(bot);
  return (
    <div className="flex flex-col gap-3">
      <Button variant="ghost" size="sm" className="self-end" onClick={() => onHistory()}>
        <Icon name="clock" />
        全部执行记录
      </Button>
      {blocked && routines.length > 0 && (
        <Card>
          <CardHeader>
            <CardTitle>例行任务执行受阻</CardTitle>
          </CardHeader>
          <p className="text-body-sm text-muted-foreground">
            {blocked} 计划保留，错过的触发不会自动补跑。
          </p>
          <Button variant="outline" size="sm" className="self-start" asChild>
            <Link to={paths.botDetails(bot.id)}>查看详情</Link>
          </Button>
        </Card>
      )}
      {routines.length === 0 ? (
        <EmptyState botId={bot.id} title="当前没有例行任务">
          在对话里告诉它「每个工作日 9 点提醒我整理待办」或「帮我盯着飞书报名表，满 30
          人就提醒我」。也可以让它生成 webhook 链接，收到新报名时自动汇总信息。
          <StartActions kind="routines" bot={bot} />
        </EmptyState>
      ) : (
        routines.map((routine) => (
          <RoutineCard
            key={routine.id}
            routine={routine}
            workspaceBlocked={Boolean(blocked)}
            chatName={chatName(routine.chatId)}
            mentions={mentions}
            now={now}
            onToggle={(enabled) => onToggle(routine.id, enabled)}
            onTrigger={() => onTrigger(routine.id)}
            onHistory={() => onHistory(routine.id)}
            onDelete={() => onDelete(routine.id)}
          />
        ))
      )}
    </div>
  );
}
