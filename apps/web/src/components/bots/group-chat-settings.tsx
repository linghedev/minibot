/** 群聊创建和管理共用的弹窗。单独记录是否允许全团队，负责人随可选成员范围更新。 */
import { type ReactElement, type SubmitEvent, useId, useState } from "react";
import {
  type Bot,
  type Chat,
  type CreateChatBody,
  type UpdateChatBody,
  createChatBodySchema,
  updateChatBodySchema,
} from "@minibot/protocol/api";
import { BotAvatar } from "#components/graphics/bot-avatar.tsx";
import { Icon } from "#components/graphics/icon.tsx";
import { WorkingDots } from "#components/status.tsx";
import { Button } from "#components/ui/button.tsx";
import {
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "#components/ui/dialog.tsx";
import { FieldHint, Input, Label } from "#components/ui/input.tsx";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "#components/ui/select.tsx";
import { schemaProblem } from "#lib/form.ts";
import { useAction } from "#lib/use-action.ts";
import { groupChatChanges } from "./group-chat-settings.logic.ts";

/** Bot 列表取到后才能保存，失败时可在表单里重试。 */
export type GroupChatBots =
  | { data: readonly Pick<Bot, "id" | "name">[] }
  | { error?: string | undefined; onRetry?: () => void };

type Mode =
  | { kind: "create"; onSave: (body: CreateChatBody) => Promise<unknown> | void }
  | {
      kind: "edit";
      chat: Extract<Chat, { kind: "group" }>;
      onSave: (body: UpdateChatBody) => Promise<unknown> | void;
    };

const NO_LEAD = "none";

function GroupChatForm({
  bots,
  mode,
  onClose,
}: {
  bots: GroupChatBots;
  mode: Mode;
  onClose: () => void;
}) {
  const id = useId();
  // 用打开弹窗时的设置比较改动，避免把其他成员同时保存的字段改回原值。
  const [initial] = useState(mode.kind === "edit" ? mode.chat : undefined);
  const [name, setName] = useState(initial?.name ?? "");
  const [members, setMembers] = useState(initial?.memberBotIds ?? []);
  const [allowAll, setAllowAll] = useState(initial?.memberBotIds === undefined);
  const [lead, setLead] = useState(initial?.leadBotId ?? null);
  const [search, setSearch] = useState("");
  const body = { name: name.trim(), memberBotIds: members, leadBotId: lead };
  const changes = initial && groupChatChanges(initial, body, allowAll);
  const nameProblem = schemaProblem(createChatBodySchema.shape.name, name);
  const problem = changes
    ? schemaProblem(updateChatBodySchema, changes)
    : schemaProblem(createChatBodySchema, body);
  const save = useAction(() =>
    mode.kind === "edit" ? mode.onSave(changes ?? {}) : mode.onSave(body),
  );
  const list = "data" in bots ? bots.data : undefined;
  const leads = list?.filter((bot) => allowAll || members.includes(bot.id)) ?? [];
  const matches = list?.filter((bot) =>
    bot.name.toLowerCase().includes(search.trim().toLowerCase()),
  );
  const selectedLead = leads.find((bot) => bot.id === lead)?.id ?? NO_LEAD;
  const nameError = name.trim() ? nameProblem : undefined;
  const isEdit = mode.kind === "edit";
  const saveLabel = isEdit ? "保存更改" : "创建群聊";
  const saveDisabled =
    !list ||
    (!allowAll && !members.length && initial?.memberBotIds?.length !== 0) ||
    Boolean(nameProblem || problem) ||
    save.pending ||
    Boolean(changes && !Object.keys(changes).length);
  const submit = async (event: SubmitEvent) => {
    event.preventDefault();
    if (saveDisabled) return;
    if (await save.run()) onClose();
  };

  function selectMembers(next: string[], all = false) {
    setMembers(next);
    setAllowAll(all);
    if (lead && !all && !next.includes(lead)) setLead(null);
    save.reset();
  }

  return (
    <DialogContent
      aria-describedby={undefined}
      className="max-h-[calc(100dvh-1rem)] grid-rows-1 overflow-hidden p-0"
      showCloseButton={!save.pending}
      onEscapeKeyDown={(event) => {
        if (save.pending) event.preventDefault();
      }}
      onInteractOutside={(event) => {
        if (save.pending) event.preventDefault();
      }}
    >
      <form className="flex min-h-0 flex-col" onSubmit={submit} aria-busy={save.pending}>
        <DialogHeader className="shrink-0 px-5 pt-5">
          <DialogTitle>{isEdit ? "管理群聊" : "新建群聊"}</DialogTitle>
        </DialogHeader>
        <div className="flex min-h-0 flex-col gap-4 overflow-y-auto px-5 py-4">
          <div className="flex shrink-0 flex-col gap-1.5">
            <Label htmlFor={`${id}-name`}>群聊名称</Label>
            <Input
              id={`${id}-name`}
              value={name}
              disabled={save.pending}
              aria-invalid={Boolean(nameError)}
              aria-describedby={nameError ? `${id}-name-error` : undefined}
              onChange={(event) => {
                setName(event.target.value);
                save.reset();
              }}
            />
            {nameError && (
              <FieldHint id={`${id}-name-error`} error>
                {nameError}
              </FieldHint>
            )}
          </div>
          <div
            className="flex shrink-0 flex-col gap-1.5"
            aria-labelledby={`${id}-members`}
            role="group"
          >
            <div className="flex min-h-7 flex-wrap items-center justify-between gap-x-2">
              <span id={`${id}-members`} className="text-label-md text-muted-foreground">
                Bot 成员
              </span>
              {list && (
                <div className="flex items-center gap-1.5 text-label-sm text-muted-foreground">
                  <span aria-live="polite">
                    {allowAll ? "团队所有 Bot" : `已选 ${members.length} 个 Bot`}
                  </span>
                  {!allowAll && (
                    <Button
                      variant="ghost"
                      size="sm"
                      disabled={save.pending}
                      onClick={() => selectMembers([], true)}
                    >
                      允许全部
                    </Button>
                  )}
                </div>
              )}
            </div>
            {list && matches && (
              <>
                {list.length > 0 && (
                  <div className="relative">
                    <Icon
                      name="search"
                      className="pointer-events-none absolute top-1/2 left-3 -translate-y-1/2 text-muted-foreground"
                    />
                    <Input
                      type="search"
                      aria-label="搜索 Bot"
                      placeholder="搜索 Bot"
                      className="pl-9"
                      value={search}
                      disabled={save.pending}
                      onChange={(event) => setSearch(event.target.value)}
                      onKeyDown={(event) => {
                        if (event.key === "Enter" && !event.nativeEvent.isComposing)
                          event.preventDefault();
                      }}
                    />
                  </div>
                )}
                {matches.length > 0 ? (
                  <div className="max-h-40 overflow-y-auto overscroll-contain rounded-md border p-1">
                    {matches.map((bot) => (
                      <Button
                        key={bot.id}
                        variant="ghost"
                        className="group w-full justify-start gap-2 rounded-sm px-2 text-foreground aria-pressed:bg-selected"
                        aria-pressed={members.includes(bot.id)}
                        disabled={save.pending}
                        onClick={() =>
                          selectMembers(
                            members.includes(bot.id)
                              ? members.filter((member) => member !== bot.id)
                              : [...members, bot.id],
                          )
                        }
                      >
                        <BotAvatar id={bot.id} size={24} />
                        <span className="min-w-0 flex-1 truncate text-left">{bot.name}</span>
                        <span
                          aria-hidden="true"
                          className="inline-flex size-5 shrink-0 items-center justify-center rounded-sm border border-input group-aria-pressed:border-primary group-aria-pressed:bg-primary group-aria-pressed:text-primary-foreground"
                        >
                          <Icon name="check" className="invisible group-aria-pressed:visible" />
                        </span>
                      </Button>
                    ))}
                  </div>
                ) : (
                  <FieldHint>{list.length ? "没有匹配的 Bot" : "团队还没有 Bot"}</FieldHint>
                )}
                <FieldHint>
                  {allowAll
                    ? "可以 @ 团队所有 Bot。选中后只允许指定的 Bot。"
                    : members.length
                      ? "只有选中的 Bot 能在这里接收任务。"
                      : "群内暂无 Bot。请添加成员，或选择「允许全部」。"}
                </FieldHint>
              </>
            )}
            {!("data" in bots) &&
              (bots.error ? (
                <div className="flex flex-wrap items-center gap-2">
                  <FieldHint error role="alert">
                    Bot 列表没取到：{bots.error}
                  </FieldHint>
                  {bots.onRetry && (
                    <Button size="sm" variant="outline" onClick={bots.onRetry}>
                      重试
                    </Button>
                  )}
                </div>
              ) : (
                <FieldHint role="status" className="flex items-center gap-2">
                  <WorkingDots /> 正在读取 Bot 列表
                </FieldHint>
              ))}
          </div>
          <div className="flex shrink-0 flex-col gap-1.5">
            <Label htmlFor={`${id}-lead`}>默认负责人</Label>
            <Select
              value={selectedLead}
              disabled={save.pending || !leads.length}
              onValueChange={(value) => {
                setLead(value === NO_LEAD ? null : value);
                save.reset();
              }}
            >
              <SelectTrigger id={`${id}-lead`}>
                <SelectValue />
              </SelectTrigger>
              <SelectContent className="w-(--radix-select-trigger-width)">
                <SelectItem value={NO_LEAD}>无</SelectItem>
                {leads.map((bot) => (
                  <SelectItem key={bot.id} value={bot.id} className="[&>span:first-child]:truncate">
                    {bot.name}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
            <FieldHint>未点名、也未回复群内 Bot 时，由负责人回答。</FieldHint>
          </div>
        </div>
        <DialogFooter className="flex-col border-t px-5 pt-3 pb-4">
          {(save.error || (!nameProblem && problem)) && (
            <FieldHint error role="alert" className="wrap-anywhere">
              {save.error ?? problem}
            </FieldHint>
          )}
          <div className="flex gap-2">
            <Button variant="outline" disabled={save.pending} className="flex-1" onClick={onClose}>
              取消
            </Button>
            <Button type="submit" className="flex-1" disabled={saveDisabled}>
              {save.pending ? (isEdit ? "正在保存" : "正在创建") : saveLabel}
            </Button>
          </div>
        </DialogFooter>
      </form>
    </DialogContent>
  );
}

/** 创建或修改群聊。保存失败时保留输入；给了触发按钮时，关闭后把焦点交还给它。 */
export function GroupChatSettingsDialog({
  open,
  onOpenChange,
  bots,
  mode,
  trigger,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  bots: GroupChatBots;
  mode: Mode;
  trigger?: ReactElement;
}) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      {trigger && <DialogTrigger asChild>{trigger}</DialogTrigger>}
      {open && <GroupChatForm bots={bots} mode={mode} onClose={() => onOpenChange(false)} />}
    </Dialog>
  );
}
