/**
 * Bot 页的「设置」标签（PRD P-2、N-3、N-4、N-6）：名称、职责说明、选用的模型和思考强度；所在的机器（换机器、取消安排，执行中不能换）；
 * 表单的草稿是本地状态，点「保存」才交出去；
 * 保存、换机器和删除的结果在按钮旁原地显示。思考强度跟着表单里选的模型判断能不能改：模型确定不支持思考时禁用，
 * 草稿里的值不清掉，换回支持的模型照旧生效。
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
import { Card, CardDescription, CardHeader, CardTitle } from "#components/ui/card.tsx";
import { FieldHint, Input, Label, Textarea } from "#components/ui/input.tsx";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "#components/ui/select.tsx";
import { MachineSelect } from "#components/bots/machine-select.tsx";
import { botLook, NO_MACHINE } from "#lib/bots/machine.ts";
import { nameProblem } from "#lib/bots/form.ts";
import { modelAvailable, thinkingUnsupported } from "#lib/settings/providers.ts";
import { useAction } from "#lib/use-action.ts";
import { THINKING_LEVELS, type Thinking } from "@minibot/protocol";
import type { Bot, Machine, Provider } from "@minibot/protocol/api";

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

// 「所在的机器」：选一台（或先不安排）再点「换过去」。执行中不能换（server 也会拒绝，409）。
function MachineCard({
  bot,
  machines,
  onMove,
}: {
  bot: Bot;
  machines: readonly Machine[];
  onMove: (machineId: string | null) => Promise<unknown> | void;
}) {
  const current = bot.machineId ?? NO_MACHINE;
  // 选的那一项记着选的时候它在哪：之后它被换走了（别的成员换的），选择回到它现在所在的机器。
  const [picked, setPicked] = useState<{ value: string; from: string }>();
  const choice = picked?.from === current ? picked.value : current;
  const missing = choice !== NO_MACHINE && !machines.some((m) => m.id === choice);
  // 换好后的那句话，只在它还在那台机器上时显示。
  const [moved, setMoved] = useState<{ to: string; text: string }>();
  const move = useAction(onMove);
  const busy = bot.running || move.pending;
  const submit = async () => {
    if (choice === current || busy || missing) return;
    const target = choice === NO_MACHINE ? null : choice;
    const name = machines.find((m) => m.id === target)?.name;
    if (await move.run(target))
      setMoved({ to: choice, text: name ? `已换到 ${name}` : "已取消它的机器" });
  };
  return (
    <Card>
      <CardHeader>
        <CardTitle>所在的机器</CardTitle>
      </CardHeader>
      <div className="flex items-center gap-2">
        <div className="min-w-0 flex-1">
          <MachineSelect
            id="bot-machine"
            machines={machines}
            value={choice}
            disabled={busy}
            onChange={(value) => {
              setPicked({ value, from: current });
              move.reset();
            }}
          />
        </div>
        <Button
          variant="outline"
          disabled={choice === current || busy || missing}
          onClick={() => void submit()}
        >
          {move.pending ? "正在更改" : "换过去"}
        </Button>
      </div>
      {missing ? (
        <FieldHint error>所选机器已移除，请重新选择。</FieldHint>
      ) : move.error ? (
        <FieldHint error>没有换：{move.error}</FieldHint>
      ) : choice !== current && choice !== NO_MACHINE && bot.machineId ? (
        <FieldHint>换机对全团队和例行任务生效。原机器上的文件不会转移。</FieldHint>
      ) : moved?.to === current && choice === current ? (
        <FieldHint>{moved.text}</FieldHint>
      ) : null}
      {bot.running && (
        <p className="text-label-sm text-muted-foreground">
          它正在执行任务，等任务结束后再换机器。
        </p>
      )}
    </Card>
  );
}

/**
 * 表单草稿只在第一次渲染时从 `bot` 取值：切换到另一个 Bot 时，外层要给 `key={bot.id}` 让它重新开始。
 * @param props.machine 它所在的机器；没有机器（D1）时不传
 * @param props.machines 可以换过去的机器
 * @param props.defaultModel 团队的默认模型，还没选时是 `undefined`
 * @param props.takenNames 其他 Bot 已经用掉的名称（名称全团队唯一）
 * @param props.routineCount 删除确认里说明会一起删掉几条例行任务；还不知道有几条时不传
 * @param props.onSave 保存。返回 Promise 时等它结束才显示「已保存」，被拒绝时显示它的原因
 * @param props.onMove 换机器，参数是机器 id，`null` 是取消安排；约定同 `onSave`
 * @param props.onDelete 删除，约定同 `onSave`；成功后由外层跳走
 */
export function BotSettingsView({
  bot,
  machine,
  machines,
  providers,
  defaultModel,
  takenNames,
  routineCount = 0,
  onSave,
  onMove,
  onDelete,
}: {
  bot: Bot;
  machine?: Machine | undefined;
  machines: readonly Machine[];
  providers: readonly Provider[];
  defaultModel: string | undefined;
  takenNames: ReadonlySet<string>;
  routineCount?: number | undefined;
  onSave: (draft: BotDraft) => Promise<unknown> | void;
  onMove: (machineId: string | null) => Promise<unknown> | void;
  onDelete: () => Promise<unknown> | void;
}) {
  const location = useLocation();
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
      <Card>
        <form onSubmit={submit} className="flex flex-col gap-5">
          <div className="flex items-center gap-4">
            <BotAvatar id={bot.id} size={56} mood={botLook(machine, false).mood} />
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
      <MachineCard bot={bot} machines={machines} onMove={onMove} />
      <Card className="flex-row flex-wrap items-center justify-between">
        <div className="space-y-1">
          <CardTitle>删除这个 Bot</CardTitle>
          <CardDescription>
            它的对话、例行任务、它自己的技能和连接会一起删除。已交付的文件和文档保留在团队资料库里。机器上的工作日志不受影响。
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
            例行任务、它自己的技能和连接会一起删除，不能恢复。已交付的文件和文档保留在团队资料库里。机器上的工作日志不受影响。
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
