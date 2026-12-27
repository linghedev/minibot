/**
 * 新建 Bot（PRD N-3）和新建群聊（C-1）的弹窗。只做表单和校验，创建交给外层。
 * 创建成功后弹窗自己关上；失败时留在原地，在按钮上方显示原因。
 * 弹窗关上后表单清空：内容放在只在打开时才挂载的子组件里。
 */
import { type SubmitEvent, useState } from "react";
import { AvatarPicker } from "./avatar-picker.tsx";
import { BotAvatar, botLook } from "#components/graphics/bot-avatar.tsx";
import { ModelSelect } from "#components/models/model-select.tsx";
import { Button } from "#components/ui/button.tsx";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "#components/ui/dialog.tsx";
import { FieldHint, Input, Label, Textarea } from "#components/ui/input.tsx";
import { MachineLoadStatus, MachineSelect } from "./machine-select.tsx";
import { newBotMachine, NO_MACHINE } from "#lib/bots/machine.ts";
import { nameProblem } from "#lib/bots/form.ts";
import { schemaProblem } from "#lib/form.ts";
import { useAction } from "#lib/use-action.ts";
import { cn } from "#lib/utils.ts";
import {
  type BotAvatarLook,
  createChatBodySchema,
  type Machine,
  type Provider,
} from "@minibot/protocol/api";

/**
 * 新建 Bot 时填的内容。`model` 为 `undefined` 表示用默认模型；`machineId` 为 `undefined` 表示先不安排。
 * `avatar` 总是有：没选时是按名称算的那个，和弹窗里预览的一样。
 */
type NewBotDraft = {
  name: string;
  prompt: string;
  model: string | undefined;
  machineId: string | undefined;
  avatar: BotAvatarLook;
};

function NewBotForm({
  machines,
  machineError,
  onRetryMachines,
  machineId,
  providers,
  defaultModel,
  takenNames,
  onCreate,
  onClose,
}: {
  machines: readonly Machine[] | undefined;
  machineError?: string | undefined;
  onRetryMachines?: () => void;
  machineId?: string | undefined;
  providers: readonly Provider[];
  defaultModel: string | undefined;
  takenNames: ReadonlySet<string>;
  onCreate: (draft: NewBotDraft) => Promise<unknown> | void;
  onClose: () => void;
}) {
  const create = useAction(onCreate);
  const [draft, setDraft] = useState({
    name: "",
    prompt: "",
    model: undefined as string | undefined,
    machine: undefined as string | undefined,
    // 没选过时跟着名称变，选过之后固定。
    avatar: undefined as BotAvatarLook | undefined,
  });
  const name = draft.name.trim();
  const previewId = name || "新 Bot";
  const avatar = draft.avatar ?? botLook(previewId);
  const machine = newBotMachine(machines, draft.machine ?? machineId);
  const problem = nameProblem(takenNames, name);
  const disabled = Boolean(problem) || !machine.value || create.pending;
  // 还没填名称时不报「请填写名称」，只是不能提交。
  const nameError = name ? problem : undefined;
  const submit = async (e: SubmitEvent) => {
    e.preventDefault();
    if (disabled) return;
    const created = await create.run({
      name,
      prompt: draft.prompt,
      model: draft.model,
      machineId: machine.value === NO_MACHINE ? undefined : machine.value,
      avatar,
    });
    if (created) onClose();
  };
  return (
    <form onSubmit={submit} className="flex min-h-0 flex-col">
      <DialogTitle className="px-14 pt-5 pb-1 text-center">新建 Bot</DialogTitle>
      <div className="@container flex min-h-0 flex-col gap-3 overflow-y-auto overscroll-contain px-4 py-2 [@media(max-height:46rem)]:gap-2 [@media(max-height:46rem)]:py-1">
        <BotAvatar
          id={previewId}
          avatar={avatar}
          size={88}
          className="min-h-12 shrink self-center [&>svg]:h-full"
        />
        <div className="flex flex-col gap-1.5">
          <Label htmlFor="new-bot-name" className="px-3">
            名称
          </Label>
          <Input
            id="new-bot-name"
            value={draft.name}
            aria-invalid={Boolean(nameError)}
            aria-describedby={nameError ? "new-bot-name-error" : undefined}
            onChange={(e) => setDraft({ ...draft, name: e.target.value })}
          />
          {nameError && (
            <FieldHint id="new-bot-name-error" error className="wrap-anywhere">
              {nameError}
            </FieldHint>
          )}
        </div>
        <AvatarPicker
          value={avatar}
          onChange={(picked) => setDraft({ ...draft, avatar: picked })}
        />
        <div className="flex flex-col gap-1.5">
          <Label htmlFor="new-bot-prompt" className="px-3">
            职责说明
          </Label>
          <Textarea
            id="new-bot-prompt"
            className="min-h-16 max-h-40"
            value={draft.prompt}
            onChange={(e) => setDraft({ ...draft, prompt: e.target.value })}
          />
        </div>
        <div className="grid grid-cols-1 gap-3 @sm:grid-cols-3">
          <div
            className={cn(
              "flex min-w-0 flex-col gap-1.5",
              machine.hidden || !machines ? "col-span-full" : "@sm:col-span-2",
            )}
          >
            <Label htmlFor="new-bot-model" className="px-3">
              模型
            </Label>
            <ModelSelect
              id="new-bot-model"
              providers={providers}
              value={draft.model}
              withDefault
              modelNameOnly
              defaultModel={defaultModel}
              onChange={(model) => setDraft({ ...draft, model })}
            />
          </div>
          {machines && !machine.hidden && (
            <div className="flex min-w-0 flex-col gap-1.5">
              <Label htmlFor="new-bot-machine" className="px-3">
                机器
              </Label>
              <MachineSelect
                id="new-bot-machine"
                machines={machines}
                value={machine.value}
                onChange={(picked) => setDraft({ ...draft, machine: picked })}
              />
              {machine.removed && <FieldHint error>所选机器已移除，请重新选择。</FieldHint>}
              {!machines.length && <FieldHint>还没有机器，可以选「先不安排」。</FieldHint>}
            </div>
          )}
        </div>
        {!machines && <MachineLoadStatus error={machineError} onRetry={onRetryMachines} />}
      </div>
      {create.error && (
        <FieldHint error role="alert" className="px-4 wrap-anywhere">
          {create.error}
        </FieldHint>
      )}
      <DialogFooter className="px-4 pt-2 pb-4">
        <Button variant="outline" className="flex-1" onClick={onClose}>
          取消
        </Button>
        <Button type="submit" className="flex-1" disabled={disabled}>
          创建
        </Button>
      </DialogFooter>
    </form>
  );
}

/**
 * 新建 Bot 的弹窗。没选头像时按名称实时预览，选过形状或颜色后固定。
 * @param props.machineId 预先选中的机器（从机器页某一行点进来时）；不给时选主机
 * @param props.defaultModel 团队的默认模型，还没选时是 `undefined`
 * @param props.onCreate 创建。返回 Promise 时等它结束才关弹窗，被拒绝时显示它的原因
 */
export function NewBotDialog({
  open,
  onOpenChange,
  ...form
}: Omit<Parameters<typeof NewBotForm>[0], "onClose"> & {
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent
        aria-describedby={undefined}
        className="max-h-[calc(100dvh-1rem)] grid-rows-1 overflow-hidden p-0"
      >
        {open && <NewBotForm {...form} onClose={() => onOpenChange(false)} />}
      </DialogContent>
    </Dialog>
  );
}

function NewChatForm({
  onCreate,
  onClose,
}: {
  onCreate: (name: string) => Promise<unknown> | void;
  onClose: () => void;
}) {
  const [name, setName] = useState("");
  const create = useAction(onCreate);
  const problem = schemaProblem(createChatBodySchema.shape.name, name);
  // 还没填名称时不报「请填写名称」，只是不能提交。
  const nameError = name.trim() ? problem : undefined;
  const submit = async (e: SubmitEvent) => {
    e.preventDefault();
    if (problem || create.pending) return;
    if (await create.run(name.trim())) onClose();
  };
  return (
    <form onSubmit={submit} className="grid gap-4">
      <DialogHeader>
        <DialogTitle>新建群聊</DialogTitle>
        <DialogDescription>
          多个 Bot 一起干活的地方，用 @ 指定谁来做。全团队都能看到。
        </DialogDescription>
      </DialogHeader>
      <div className="flex flex-col gap-1.5">
        <Label htmlFor="new-chat-name">名称</Label>
        <Input
          id="new-chat-name"
          placeholder="例如：项目周会"
          value={name}
          aria-invalid={Boolean(nameError)}
          onChange={(e) => setName(e.target.value)}
        />
        {nameError && <FieldHint error>{nameError}</FieldHint>}
      </div>
      {create.error && <FieldHint error>{create.error}</FieldHint>}
      <DialogFooter>
        <Button variant="outline" onClick={onClose}>
          取消
        </Button>
        <Button type="submit" disabled={Boolean(problem) || create.pending}>
          新建群聊
        </Button>
      </DialogFooter>
    </form>
  );
}

/** 新建群聊的弹窗。`onCreate` 的约定同 `NewBotDialog`。 */
export function NewChatDialog({
  open,
  onOpenChange,
  onCreate,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onCreate: (name: string) => Promise<unknown> | void;
}) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent>
        {open && <NewChatForm onCreate={onCreate} onClose={() => onOpenChange(false)} />}
      </DialogContent>
    </Dialog>
  );
}
