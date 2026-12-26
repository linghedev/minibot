/**
 * Bot 页的「例行任务」标签（PRD R-7、P-4）：这个 Bot 名下的定时与 webhook。
 * 成员只能启用、停用、立即触发、删除，不能新建和修改；要改，到「对话」里让 Bot 用 routine 工具改。
 */
import { useState } from "react";
import { CopyField } from "#components/copy-field.tsx";
import { Icon } from "#components/graphics/icon.tsx";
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
import { useAction } from "#lib/use-action.ts";
import { cn } from "#lib/utils.ts";

function scheduleText(routine: Routine, now: number) {
  const s = routine.schedule;
  if (!s) return undefined;
  return s.kind === "cron"
    ? `${s.text}（${s.timezone}）`
    : `${formatTime(s.at, now)}（${s.timezone}），只触发一次`;
}

function RoutineCard({
  routine,
  chatName,
  mentions,
  now,
  onToggle,
  onTrigger,
  onDelete,
}: {
  routine: Routine;
  chatName: string;
  mentions: ReadonlySet<string>;
  now: number;
  onToggle: (enabled: boolean) => Promise<unknown> | void;
  onTrigger: () => Promise<unknown> | void;
  onDelete: () => Promise<unknown> | void;
}) {
  const [confirming, setConfirming] = useState(false);
  const toggle = useAction(onToggle);
  const trigger = useAction(onTrigger);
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
        <CardTitle className={cn(dim)}>{routine.name}</CardTitle>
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
        <label className="ml-auto flex items-center gap-2 text-label-md text-muted-foreground">
          {routine.enabled ? "已启用" : "已停用"}
          <Switch
            checked={routine.enabled}
            disabled={toggle.pending}
            onCheckedChange={(enabled) => void toggle.run(enabled)}
          />
        </label>
      </CardHeader>
      <div className={cn("flex flex-col gap-3", dim)}>
        <p className="text-body-sm whitespace-pre-wrap">
          <InlineText text={routine.instruction} mentions={mentions} />
        </p>
        {routine.webhook && <CopyField value={routine.webhook} label="复制链接" />}
        <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-label-sm text-muted-foreground">
          {scheduleText(routine, now) && (
            <span className="font-mono">{scheduleText(routine, now)}</span>
          )}
          <span>发到{chatName}</span>
          {routine.enabled && routine.nextAt && (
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
      <div className="flex flex-wrap items-center gap-2">
        <Button
          variant="outline"
          size="sm"
          disabled={trigger.pending}
          onClick={() => void trigger.run()}
        >
          {trigger.pending ? "正在触发" : "立即触发"}
        </Button>
        <Button variant="destructive" size="sm" onClick={() => setConfirming(true)}>
          删除
        </Button>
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
 * @param props.chatName 例行任务发到哪个对话，返回「自己的对话」或「群聊 # 读书会」这样的文字
 * @param props.mentions 指令里哪些 `@名称` 要高亮
 * @param props.onToggle 启用或停用。三个操作返回 Promise 时，等待期间按钮不可点，失败的原因写在卡片里
 * @param props.onTrigger 立即触发，成功后由调用方跳到它的目标对话
 */
export function BotRoutinesView({
  bot,
  routines,
  chatName,
  mentions,
  now,
  onToggle,
  onTrigger,
  onDelete,
}: {
  bot: Bot;
  routines: readonly Routine[];
  chatName: (chatId: string) => string;
  mentions: ReadonlySet<string>;
  now: number;
  onToggle: (routineId: string, enabled: boolean) => Promise<unknown> | void;
  onTrigger: (routineId: string) => Promise<unknown> | void;
  onDelete: (routineId: string) => Promise<unknown> | void;
}) {
  return (
    <div className="min-h-0 flex-1 overflow-y-auto">
      <div className="mx-auto flex max-w-content flex-col gap-3 px-4 py-6 md:px-6">
        {routines.length === 0 ? (
          <EmptyState botId={bot.id} title="还没有例行任务">
            在对话里告诉它「每个工作日 9 点提醒我整理待办」。也可以让它生成 webhook
            链接，收到新报名时自动汇总信息。
          </EmptyState>
        ) : (
          routines.map((routine) => (
            <RoutineCard
              key={routine.id}
              routine={routine}
              chatName={chatName(routine.chatId)}
              mentions={mentions}
              now={now}
              onToggle={(enabled) => onToggle(routine.id, enabled)}
              onTrigger={() => onTrigger(routine.id)}
              onDelete={() => onDelete(routine.id)}
            />
          ))
        )}
      </div>
    </div>
  );
}
