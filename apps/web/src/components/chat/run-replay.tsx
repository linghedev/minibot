/** 在已结束的回复旁打开回放。继续时把所选步骤之前的记录放入当前对话草稿，交给成员核对。 */
import { useRef, useState } from "react";
import type { Bot, Message } from "@minibot/protocol/api";
import { writeClipboard } from "#components/copy-field.tsx";
import { Button } from "#components/ui/button.tsx";
import {
  Dialog,
  DialogTrigger,
  DialogContent,
  DialogTitle,
  DialogDescription,
  DialogHeader,
} from "#components/ui/dialog.tsx";
import { Icon } from "#components/graphics/icon.tsx";
import { formatTime } from "#lib/text/format.ts";
import { workDuration } from "#lib/chats/work-log.ts";
import { RUN_STATUS_TEXT, runResult } from "#lib/chats/run-result.ts";
import { cn } from "#lib/utils.ts";
import { useChatState } from "./session.tsx";
import { continuation, excerpt, replaySteps, type ReplayStep } from "./run-replay.logic.ts";

function Step({
  step,
  number,
  resume,
}: {
  step: ReplayStep;
  number: number;
  resume: (() => void) | undefined;
}) {
  const [copy, setCopy] = useState("");
  const [open, setOpen] = useState(!!step.failed);
  const output = step.output;
  const copyResult = async () => {
    const ok = await writeClipboard(output!).catch(() => false);
    setCopy(ok ? "已复制" : "复制失败，请手动选中");
  };
  return (
    <li className="relative min-w-0 pb-2 last:pb-0">
      <button
        type="button"
        aria-expanded={open}
        onClick={() => setOpen(!open)}
        className="flex min-h-10 w-full cursor-pointer items-center gap-3 text-left text-body-md hover:text-brand"
      >
        <span
          className={cn(
            "flex size-6 shrink-0 items-center justify-center rounded-full bg-muted text-label-sm tabular-nums",
            step.failed && "bg-destructive-container text-destructive",
          )}
        >
          {number}
        </span>
        <span className="min-w-0 flex-1 truncate">{excerpt(step.title, 180)}</span>
        {step.failed && <span className="text-label-sm text-destructive">失败</span>}
        <Icon
          name={open ? "chevron-down" : "chevron-right"}
          className="shrink-0 text-muted-foreground"
        />
      </button>
      {open && (
        <div className="ml-3 flex min-w-0 flex-col gap-2 border-l pl-6 text-body-sm wrap-anywhere">
          {step.input && (
            <div>
              <div className="text-label-sm text-muted-foreground">输入</div>
              <div className="whitespace-pre-wrap">{excerpt(step.input)}</div>
            </div>
          )}
          {output && (
            <div>
              <div
                className={cn(
                  "text-label-sm text-muted-foreground",
                  step.failed && "text-destructive",
                )}
              >
                {step.failed ? "失败原因" : step.id === "task" ? "任务内容" : "输出"}
              </div>
              <div className="max-h-48 overflow-auto whitespace-pre-wrap">{excerpt(output)}</div>
            </div>
          )}
          {step.note && <span className="text-muted-foreground">{step.note}</span>}
          <div className="flex flex-wrap items-center gap-1">
            {output && (
              <Button variant="ghost" size="sm" onClick={() => void copyResult()}>
                <Icon name="copy" />
                {copy === "已复制" ? copy : "复制结果"}
              </Button>
            )}
            {resume && (
              <Button variant="outline" size="sm" onClick={resume}>
                从这步继续
              </Button>
            )}
            {copy && copy !== "已复制" && <span role="status">{copy}</span>}
          </div>
        </div>
      )}
    </li>
  );
}

/** 只有当前对话仍能选择原 Bot 时，才提供继续处理。 */
export function RunReplay({
  message,
  bot,
  group,
}: {
  message: Message;
  bot: Bot | undefined;
  group: boolean;
}) {
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const continuing = useRef(false);
  const { draft } = useChatState(message.chatId);
  const run = message.run;
  if (!run || run.status === "running" || run.status === "lost") return null;
  const steps = open ? replaySteps(message) : [];
  const failures = steps.filter((step) => step.failed).length;
  function resume(index: number) {
    if (!bot) return;
    const reference = message.reference;
    if (
      !draft.prepare(
        "从第 " + (index + 1) + " 步继续",
        continuation(steps, index, group ? bot.name : undefined),
        reference?.author.kind === "member" ? reference : undefined,
        true,
        group ? [{ kind: "bot", id: bot.id, start: 0, end: bot.name.length + 1 }] : undefined,
      )
    ) {
      setBusy(true);
      return;
    }
    continuing.current = true;
    setOpen(false);
  }
  return (
    <Dialog
      open={open}
      onOpenChange={(value) => {
        setOpen(value);
        setBusy(false);
      }}
    >
      <DialogTrigger asChild>
        <Button variant="ghost" size="sm">
          <Icon name="clock" />
          查看过程
        </Button>
      </DialogTrigger>
      <DialogContent
        className="max-h-[85dvh] max-w-xl grid-rows-[auto_minmax(0,1fr)]"
        onCloseAutoFocus={(event) => {
          if (!continuing.current) return;
          continuing.current = false;
          event.preventDefault();
          draft.requestFocus();
        }}
      >
        <DialogHeader>
          <DialogTitle>执行过程</DialogTitle>
          <DialogDescription>
            {[
              formatTime(run.startedAt),
              workDuration(run, run.startedAt),
              RUN_STATUS_TEXT[runResult(run.status, message.parts).kind],
              steps.length + " 步",
            ]
              .filter(Boolean)
              .join(" · ")}
            {failures > 0 && <span className="text-destructive"> · {failures} 步失败</span>}
          </DialogDescription>
          {busy && (
            <span role="alert" className="text-body-sm text-attention">
              消息正在发送，请稍后再试。
            </span>
          )}
        </DialogHeader>
        <ol className="min-w-0 overflow-y-auto pr-2">
          {steps.map((step, index) => (
            <Step
              key={step.id}
              step={step}
              number={index + 1}
              resume={bot && !run.resultUnsaved ? () => resume(index) : undefined}
            />
          ))}
        </ol>
      </DialogContent>
    </Dialog>
  );
}
