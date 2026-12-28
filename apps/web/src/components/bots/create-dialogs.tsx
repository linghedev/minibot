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
import { Dialog, DialogContent, DialogFooter, DialogTitle } from "#components/ui/dialog.tsx";
import { FieldHint, Input, Label, Textarea } from "#components/ui/input.tsx";
import { nameProblem } from "#lib/bots/form.ts";
import { useAction } from "#lib/use-action.ts";
import type { BotAvatarLook, CreateChatBody, Provider } from "@minibot/protocol/api";
import {
  GroupChatSettingsDialog,
  type GroupChatBots,
  type GroupChatMembers,
} from "./group-chat-settings.tsx";

/**
 * 新建 Bot 时填的内容。`model` 为 `undefined` 表示用默认模型，工作环境交给 Server 分配。
 * `avatar` 总是有：没选时是按名称算的那个，和弹窗里预览的一样。
 */
type NewBotDraft = {
  name: string;
  prompt: string;
  model: string | undefined;
  avatar: BotAvatarLook;
};

function NewBotForm({
  providers,
  defaultModel,
  takenNames,
  onCreate,
  onClose,
}: {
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
    // 没选过时跟着名称变，选过之后固定。
    avatar: undefined as BotAvatarLook | undefined,
  });
  const name = draft.name.trim();
  const previewId = name || "新 Bot";
  const avatar = draft.avatar ?? botLook(previewId);
  const problem = nameProblem(takenNames, name);
  const disabled = Boolean(problem) || create.pending;
  // 还没填名称时不报「请填写名称」，只是不能提交。
  const nameError = name ? problem : undefined;
  const submit = async (e: SubmitEvent) => {
    e.preventDefault();
    if (disabled) return;
    const created = await create.run({
      name,
      prompt: draft.prompt,
      model: draft.model,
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
        <div className="flex min-w-0 flex-col gap-1.5">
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

/** 新建群聊，使用与群聊管理相同的成员和负责人表单。保存成功后关闭。 */
export function NewChatDialog({
  open,
  onOpenChange,
  meId,
  members,
  bots,
  onCreate,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  bots: GroupChatBots;
  meId: string;
  members: GroupChatMembers;
  onCreate: (body: CreateChatBody) => Promise<unknown> | void;
}) {
  return (
    <GroupChatSettingsDialog
      open={open}
      onOpenChange={onOpenChange}
      bots={bots}
      meId={meId}
      members={members}
      mode={{ kind: "create", onSave: onCreate }}
    />
  );
}
