/**
 * Bot 设置包含基本信息、工作环境和删除。表单草稿只在选保存后提交，
 * 思考强度随表单里的模型判断是否可改，模型暂不支持时保留已选档位。
 */
import { type SubmitEvent, useEffect, useState } from "react";
import { useLocation } from "react-router";
import { BotAvatar } from "#components/graphics/bot-avatar.tsx";
import { ModelSelect } from "#components/models/model-select.tsx";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogTitle,
} from "#components/ui/alert-dialog.tsx";
import { Button } from "#components/ui/button.tsx";
import { Card, CardDescription, CardTitle } from "#components/ui/card.tsx";
import { FieldHint, Input, Label, Textarea } from "#components/ui/input.tsx";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "#components/ui/select.tsx";
import { workspaceMood } from "#lib/bots/workspace.ts";
import { nameProblem } from "#lib/bots/form.ts";
import { modelAvailable, thinkingUnsupported } from "#lib/settings/providers.ts";
import { useAction } from "#lib/use-action.ts";
import { THINKING_LEVELS, type Thinking } from "@minibot/protocol";
import type { Bot, Machine, Provider, Routine } from "@minibot/protocol/api";
import { WorkspaceCard, type WorkspaceData } from "./workspace.tsx";

/** 「设置」表单交出去的内容。`model` 为 `undefined` 表示用默认模型。 */
export type BotDraft = {
  name: string;
  prompt: string;
  model: string | undefined;
  thinking: Thinking;
};

const THINKING_LABELS: Record<Thinking, string> = {
  off: "模型默认",
  low: "低",
  medium: "中",
  high: "高",
};

/**
 * 表单草稿只在第一次渲染时从 `bot` 取值：切换到另一个 Bot 时，外层要给 `key={bot.id}` 让它重新开始。
 * @param props.machine 承载工作环境的 Runner 信息，用于显示名称
 * @param props.machines 已登记的工作环境列表
 * @param props.defaultModel 团队的默认模型，还没选时是 `undefined`
 * @param props.takenNames 其他 Bot 已经用掉的名称（名称全团队唯一）
 * @param props.routines 受启用、更换和删除影响的例行任务
 * @param props.onSave 保存。返回 Promise 时等它结束才显示「已保存」，被拒绝时显示它的原因
 * @param props.onMove 启用或更换工作环境，只传已登记的机器 id；约定同 `onSave`
 * @param props.onDelete 删除，约定同 `onSave`；成功后由外层跳走
 */
export function BotSettingsView({
  im,
  bot,
  machine,
  machines,
  providers,
  defaultModel,
  takenNames,
  routines,
  onSave,
  onMove,
  onDelete,
}: {
  bot: Bot;
  machine?: Machine | undefined;
  machines: WorkspaceData<Machine>;
  providers: readonly Provider[];
  defaultModel: string | undefined;
  takenNames: ReadonlySet<string>;
  routines: WorkspaceData<Routine>;
  im?: React.ReactNode;
  onSave: (draft: BotDraft) => Promise<unknown> | void;
  onMove: (machineId: string) => Promise<unknown> | void;
  onDelete: () => Promise<unknown> | void;
}) {
  const location = useLocation();
  const routineCount = routines.data?.length ?? 0;
  useEffect(() => {
    const { hash } = location;
    if (!["#bot-model", "#bot-machine", "#bot-name"].includes(hash)) return;
    const timer = setTimeout(() => {
      const field = document.getElementById(hash.slice(1));
      field?.scrollIntoView({ block: "center" });
      field?.focus({ preventScroll: true });
    }, 0);
    return () => clearTimeout(timer);
  }, [location]);
  const [draft, setDraft] = useState<BotDraft>({
    name: bot.name,
    prompt: bot.prompt,
    model: bot.model,
    thinking: bot.thinking,
  });
  const [confirming, setConfirming] = useState(false);
  const save = useAction(onSave);
  const remove = useAction(onDelete);
  const name = draft.name.trim();
  const nameError = nameProblem(takenNames, name);
  const dirty =
    name !== bot.name ||
    draft.prompt !== bot.prompt ||
    draft.model !== bot.model ||
    draft.thinking !== bot.thinking;
  const noThinking = thinkingUnsupported(providers, draft.model ?? defaultModel);

  const submit = (e: SubmitEvent) => {
    e.preventDefault();
    if (nameError || !dirty || save.pending) return;
    void save.run({ ...draft, name });
  };
  const edit = (patch: Partial<BotDraft>) => {
    setDraft({ ...draft, ...patch });
    save.reset();
  };

  return (
    <div className="flex flex-col gap-4">
      {im}
      <Card>
        <form onSubmit={submit} className="flex flex-col gap-5">
          <div className="flex items-center gap-4">
            <BotAvatar id={bot.id} size={56} mood={workspaceMood(bot)} />
            <p className="text-body-sm text-muted-foreground">头像由 Bot 自动生成，改名后不变。</p>
          </div>
          <div className="flex flex-col gap-1.5">
            <Label htmlFor="bot-name">名称</Label>
            <Input
              id="bot-name"
              value={draft.name}
              aria-invalid={Boolean(nameError)}
              onChange={(e) => edit({ name: e.target.value })}
            />
            {nameError && <FieldHint error>{nameError}</FieldHint>}
          </div>
          <div className="flex flex-col gap-1.5">
            <Label htmlFor="bot-prompt">职责说明</Label>
            <Textarea
              id="bot-prompt"
              value={draft.prompt}
              onChange={(e) => edit({ prompt: e.target.value })}
              placeholder="它负责什么、做事有什么要求。每次任务都会读到。"
            />
          </div>
          <div className="flex flex-col gap-1.5">
            <Label htmlFor="bot-model">模型</Label>
            <ModelSelect
              id="bot-model"
              providers={providers}
              value={draft.model}
              withDefault
              defaultModel={defaultModel}
              onChange={(model) => edit({ model })}
            />
            {draft.model && !modelAvailable(providers, draft.model) && (
              <FieldHint error>
                还没接入这个模型的提供方。重新接入后就能继续使用，也可以换一个模型。
              </FieldHint>
            )}
          </div>
          <div className="flex flex-col gap-1.5">
            <Label htmlFor="bot-thinking">思考强度</Label>
            <Select
              value={draft.thinking}
              disabled={noThinking}
              onValueChange={(thinking) => edit({ thinking: thinking as Thinking })}
            >
              <SelectTrigger id="bot-thinking">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {THINKING_LEVELS.map((level) => (
                  <SelectItem key={level} value={level}>
                    {THINKING_LABELS[level]}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
            {noThinking && <FieldHint>所选的模型不支持思考</FieldHint>}
          </div>
          <div className="flex items-center justify-end gap-3">
            {save.error && <FieldHint error>没有保存：{save.error}</FieldHint>}
            {save.done && !dirty && (
              <span className="text-label-sm text-muted-foreground">已保存</span>
            )}
            <Button type="submit" disabled={!dirty || Boolean(nameError) || save.pending}>
              保存
            </Button>
          </div>
        </form>
      </Card>
      <WorkspaceCard
        bot={bot}
        machine={machine}
        machines={machines}
        routines={routines}
        onMove={onMove}
      />
      <Card className="flex-row flex-wrap items-center justify-between">
        <div className="space-y-1">
          <CardTitle>删除这个 Bot</CardTitle>
          <CardDescription>
            它的对话、例行任务、它自己的技能和连接会一起删除。已交付的文件和文档保留在团队资料库里。工作环境里的工作日志会保留。
          </CardDescription>
        </div>
        <Button variant="destructive" onClick={() => setConfirming(true)}>
          删除这个 Bot
        </Button>
      </Card>
      <AlertDialog
        open={confirming}
        onOpenChange={(open) => {
          setConfirming(open);
          remove.reset();
        }}
      >
        <AlertDialogContent>
          <AlertDialogTitle>删除「{bot.name}」？</AlertDialogTitle>
          <AlertDialogDescription>
            它的对话、{routineCount > 0 && `${routineCount} 条`}
            例行任务、它自己的技能和连接会一起删除，不能恢复。已交付的文件和文档保留在团队资料库里。工作环境里的工作日志会保留。
          </AlertDialogDescription>
          {remove.error && <FieldHint error>没有删除：{remove.error}</FieldHint>}
          <AlertDialogFooter>
            <AlertDialogCancel>取消</AlertDialogCancel>
            <AlertDialogAction
              disabled={remove.pending}
              onClick={(e) => {
                // 等删除有了结果再关：失败时原因要显示在这个弹窗里。成功后外层会跳走。
                e.preventDefault();
                void remove.run();
              }}
            >
              删除这个 Bot
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}
