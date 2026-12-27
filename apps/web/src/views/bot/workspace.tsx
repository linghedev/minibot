/** 工作环境的高级设置。成员先核对目标与例行任务，再提交一次显式的启用或更换。 */
import { useState } from "react";
import type { Bot, Machine, Routine } from "@minibot/protocol/api";
import { WorkspaceStatus } from "#components/bots/workspace-status.tsx";
import { Button } from "#components/ui/button.tsx";
import { Card, CardHeader, CardTitle } from "#components/ui/card.tsx";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogTitle,
  DialogTrigger,
} from "#components/ui/dialog.tsx";
import { FieldHint, Label } from "#components/ui/input.tsx";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "#components/ui/select.tsx";
import {
  canMoveWorkspace,
  workspaceOptions,
  workspaceProblem,
  workspaceStatus,
} from "#lib/bots/workspace.ts";
import { zh } from "#lib/text/spacing.ts";
import { useAction } from "#lib/use-action.ts";

/** 高级设置展示的工作环境或例行任务列表，未取得数据时显示查询状态。 */
export type WorkspaceData<T> = {
  data?: readonly T[] | undefined;
  error?: string | undefined;
  onRetry?: () => void;
};

function QueryStatus({ query, what }: { query: WorkspaceData<unknown>; what: string }) {
  return query.error ? (
    <div className="flex flex-wrap items-center gap-2">
      <FieldHint error role="alert">
        {what}没取到：{query.error}
      </FieldHint>
      <Button variant="outline" size="sm" onClick={query.onRetry}>
        重试
      </Button>
    </div>
  ) : (
    <FieldHint role="status">正在读取{what}…</FieldHint>
  );
}

/** 只有备选名单和受影响的例行任务已取到时才允许提交，失败保留确认弹窗。 */
export function WorkspaceCard({
  bot,
  machine,
  machines,
  routines,
  onMove,
}: {
  bot: Bot;
  machine?: Machine | undefined;
  machines: WorkspaceData<Machine>;
  routines: WorkspaceData<Routine>;
  onMove: (machineId: string) => Promise<unknown> | void;
}) {
  const current = bot.machineId ?? "";
  const [picked, setPicked] = useState<{ id: string; from: string }>();
  const [confirming, setConfirming] = useState(false);
  const [moved, setMoved] = useState<string>();
  const move = useAction(onMove);
  const choices = workspaceOptions(machines.data ?? []);
  const status = workspaceStatus(bot);
  const pending = status === "pending";
  const suggested = pending ? choices.find((m) => m.isHost && m.online)?.id : current;
  const choice = picked?.from === current ? picked.id : suggested;
  const target = choices.find((m) => m.id === choice);
  const usable = (m: Machine) => canMoveWorkspace(bot, m);
  const busy = move.pending || bot.running;
  const canSubmit = !move.pending && canMoveWorkspace(bot, target);
  const problem = workspaceProblem(bot);
  const submit = async () => {
    if (!routines.data || !canSubmit || !target) return;
    if (await move.run(target.id)) {
      setMoved(target.id);
      setConfirming(false);
    }
  };

  return (
    <Card id="bot-machine" tabIndex={-1}>
      <CardHeader>
        <CardTitle>高级设置</CardTitle>
      </CardHeader>
      <div>
        <div className="flex justify-start">
          <WorkspaceStatus bot={bot} machine={machine} />
        </div>
        {problem && <p className="mt-2 text-body-sm text-muted-foreground">{problem}</p>}
      </div>
      {machines.data ? (
        choices.length > 0 ? (
          <Dialog
            open={confirming}
            onOpenChange={(open) => {
              if (move.pending) return;
              setConfirming(open);
              move.reset();
            }}
          >
            <div className="flex flex-wrap items-end gap-2">
              <div className="flex min-w-32 flex-1 flex-col gap-1.5">
                <Label htmlFor="bot-workspace-target">{pending ? "启用环境" : "更换环境"}</Label>
                <Select
                  value={target?.id ?? ""}
                  disabled={busy || !choices.some(usable)}
                  onValueChange={(id) => setPicked({ id, from: current })}
                >
                  <SelectTrigger id="bot-workspace-target">
                    <SelectValue placeholder="选择工作环境" />
                  </SelectTrigger>
                  <SelectContent>
                    {choices.map((m) => (
                      <SelectItem key={m.id} value={m.id} disabled={!usable(m)}>
                        <bdi>{m.name}</bdi>
                        {choices.some((item) => item.id !== m.id && item.name === m.name) && (
                          <span className="wrap-anywhere text-muted-foreground"> · {m.id}</span>
                        )}
                        {m.id === current ? "（当前）" : ""}
                        {!m.online ? "（离线）" : ""}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
              <DialogTrigger asChild>
                <Button variant="outline" disabled={!canSubmit}>
                  {pending ? "启用…" : "更换…"}
                </Button>
              </DialogTrigger>
            </div>
            {!bot.running && !choices.some(usable) && (
              <FieldHint>暂无可选的其他在线工作环境。</FieldHint>
            )}
            {picked?.from === current && !target && (
              <FieldHint>所选环境已不可用，请重新选择。</FieldHint>
            )}
            {moved === current && status === "ready" && machine && (
              <FieldHint role="status">{zh`工作环境已设为${machine.name}`}</FieldHint>
            )}
            <DialogContent
              className="max-h-[calc(100dvh-2rem)] overflow-y-auto"
              showCloseButton={false}
            >
              <DialogTitle>{pending ? "启用" : "更换"}工作环境</DialogTitle>
              <DialogDescription className="wrap-anywhere">
                {target && (
                  <>
                    「{bot.name}」将在「<bdi>{target.name}</bdi>」运行，影响全团队。
                    <code className="mt-1 block text-mono-md">{target.id}</code>
                  </>
                )}
              </DialogDescription>
              <p className="text-body-sm">
                团队对话、记忆和交付成果会保留。原环境的本地文件、会话和摘要不会迁移。设备授权需由所有者重新授予。
              </p>
              {routines.data ? (
                routines.data.length > 0 && (
                  <div className="flex min-w-0 flex-col gap-1.5 text-body-sm">
                    <p>受影响的例行任务</p>
                    <ul className="max-h-36 list-disc space-y-1 overflow-y-auto pl-5 text-muted-foreground">
                      {routines.data.map((routine) => (
                        <li key={routine.id} className="wrap-anywhere">
                          {routine.name} · {routine.enabled ? "已启用" : "已停用"}
                        </li>
                      ))}
                    </ul>
                    <p className="text-muted-foreground">
                      已启用的任务按原计划执行，错过的触发不会补跑。
                    </p>
                  </div>
                )
              ) : (
                <QueryStatus query={routines} what="例行任务" />
              )}
              {bot.running ? (
                <FieldHint>等任务结束后再更换工作环境。</FieldHint>
              ) : (
                !target?.online && <FieldHint>目标环境暂不可用，请重新选择。</FieldHint>
              )}
              {move.error && (
                <FieldHint error role="alert">
                  {move.error}
                </FieldHint>
              )}
              <DialogFooter>
                <Button
                  variant="outline"
                  autoFocus
                  disabled={move.pending}
                  onClick={() => setConfirming(false)}
                >
                  取消
                </Button>
                <Button disabled={!canSubmit || !routines.data} onClick={() => void submit()}>
                  {move.pending ? "正在保存…" : pending ? "确认启用" : "确认更换"}
                </Button>
              </DialogFooter>
            </DialogContent>
          </Dialog>
        ) : (
          <FieldHint>暂无可选的工作环境。</FieldHint>
        )
      ) : (
        <QueryStatus query={machines} what="工作环境列表" />
      )}
      {bot.running && <FieldHint>它正在执行任务，等任务结束后再更换工作环境。</FieldHint>}
    </Card>
  );
}
