/** 新建和管理群聊共用的表单。成员范围、Bot 范围和接话方式独立保存，空的 Bot 名单用于纯人群。 */
import { type ReactElement, type SubmitEvent, useId, useState } from "react";
import {
  type Bot,
  type CreateChatBody,
  type Member,
  type UpdateChatBody,
  createChatBodySchema,
  updateChatBodySchema,
} from "@minibot/protocol/api";
import { BotAvatar, MemberAvatar } from "#components/graphics/bot-avatar.tsx";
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
import { Switch } from "#components/ui/switch.tsx";
import type { GroupChat } from "#lib/chats/groups.ts";
import { schemaProblem } from "#lib/form.ts";
import { useAction } from "#lib/use-action.ts";
import {
  type BotEdits,
  groupBots,
  groupChatChanges,
  groupPeople,
  suggestedGroupName,
  toggleMember,
} from "./group-chat-settings.logic.ts";

type Directory<T> = { data: readonly T[] } | { error?: string | undefined; onRetry?: () => void };
type BotName = Pick<Bot, "id" | "name">;

/** 保存前须取到团队 Bot，空数组表示团队还没有 Bot。 */
export type GroupChatBots = Directory<BotName>;

/** 团队成员名单含邮箱，用于分辨同名的人。 */
export type GroupChatMembers = Directory<Member>;

type Mode =
  | { kind: "create"; onSave: (body: CreateChatBody) => Promise<unknown> | void }
  | { kind: "edit"; chat: GroupChat; onSave: (body: UpdateChatBody) => Promise<unknown> | void };

function RosterRows({
  entries,
  selected,
  locked,
  onChange,
}: {
  entries: readonly (Member | BotName)[];
  selected: string[];
  locked?: string | undefined;
  onChange: (ids: string[]) => void;
}) {
  return entries.map((item) => {
    const person = "email" in item ? item : undefined;
    const chosen = selected.includes(item.id);
    return (
      <Button
        key={item.id}
        variant="ghost"
        aria-pressed={chosen}
        disabled={item.id === locked}
        className="group h-11 w-full justify-start gap-2 rounded-sm px-2 text-foreground"
        onClick={() => onChange(toggleMember(selected, item.id))}
      >
        {person ? <MemberAvatar member={person} size={32} /> : <BotAvatar id={item.id} size={32} />}
        <span className="min-w-0 flex-1 truncate text-left">{item.name}</span>
        {person && (
          <span
            className="max-w-1/2 truncate text-label-sm text-muted-foreground"
            title={person.email}
          >
            {item.id === locked ? "我" : person.email}
          </span>
        )}
        <span
          aria-hidden="true"
          className="inline-flex size-5 shrink-0 items-center justify-center rounded-sm border border-input group-aria-pressed:border-primary group-aria-pressed:bg-primary group-aria-pressed:text-primary-foreground"
        >
          <Icon name="check" className="invisible group-aria-pressed:visible" />
        </span>
      </Button>
    );
  });
}

function GroupChatForm({
  bots,
  members,
  meId,
  mode,
  onClose,
}: {
  bots: readonly BotName[];
  members: readonly Member[];
  meId: string;
  mode: Mode;
  onClose: () => void;
}) {
  const id = useId();
  const current = mode.kind === "edit" ? mode.chat : undefined;
  const [nameEdit, setNameEdit] = useState<{ base: string; value: string }>();
  const name = nameEdit?.value ?? current?.name ?? "";
  const nameConflict = !!(
    current &&
    nameEdit &&
    nameEdit.base !== current.name &&
    name.trim() !== current.name
  );
  const [peopleEdits, setPeopleEdits] = useState<Map<string, boolean> | null>();
  const [botEdits, setBotEdits] = useState<BotEdits>();
  const { ids: botIds, reply, conflict: botConflict } = groupBots(current, botEdits);
  const conflict = nameConflict || botConflict;
  const [search, setSearch] = useState("");
  const query = search.trim().toLowerCase();
  const visiblePeople = members.filter(
    (person) =>
      person.name.toLowerCase().includes(query) || person.email.toLowerCase().includes(query),
  );
  const visibleBots = bots.filter((bot) => bot.name.toLowerCase().includes(query));
  const { people, ids: userIds, edit } = groupPeople(members, current, peopleEdits);
  const selected = bots.filter((bot) => !botIds || botIds.includes(bot.id));
  const leadBotId = reply.startsWith("lead:") ? reply.slice(5) : null;
  const lead = selected.find((bot) => bot.id === leadBotId);
  const suggested = suggestedGroupName([...people, ...selected]);
  const body: CreateChatBody = {
    name: name.trim() || (current ? "" : suggested),
    ...(userIds && { memberUserIds: userIds }),
    ...(botIds ? { botScope: "selected", memberBotIds: botIds } : { botScope: "all" }),
    leadBotId,
    autoReply: reply === "auto",
  };
  const changes = current && groupChatChanges(current, body, userIds === null);
  const nameProblem = schemaProblem(createChatBodySchema.shape.name, body.name);
  const problem = changes
    ? schemaProblem(updateChatBodySchema, changes)
    : schemaProblem(createChatBodySchema, body);
  const save = useAction(() =>
    mode.kind === "edit" ? mode.onSave(changes ?? {}) : mode.onSave(body),
  );
  const removed =
    current &&
    bots.some(
      (bot) =>
        (!current.memberBotIds || current.memberBotIds.includes(bot.id)) &&
        botIds &&
        !botIds.includes(bot.id),
    );
  const saveDisabled = Boolean(
    conflict || nameProblem || problem || save.pending || (changes && !Object.keys(changes).length),
  );
  const submit = async (event: SubmitEvent) => {
    event.preventDefault();
    if (!saveDisabled && (await save.run())) onClose();
  };
  const selectBots = (ids: string[] | undefined) => {
    setBotEdits({
      base: current,
      ids,
      reply: leadBotId && ids && !ids.includes(leadBotId) ? "mention" : reply,
    });
    save.reset();
  };
  const selectPeople = (ids: string[] | null) => {
    setPeopleEdits(ids === null ? null : edit(ids));
    save.reset();
  };
  return (
    <DialogContent
      aria-describedby={`${id}-visibility`}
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
          <DialogTitle>{current ? "管理群聊" : "新建群聊"}</DialogTitle>
          <FieldHint id={`${id}-visibility`}>
            团队里的人都能查看消息，也能随时加入或退出。
          </FieldHint>
        </DialogHeader>
        <fieldset
          disabled={save.pending || conflict}
          className="flex min-h-0 min-w-0 flex-col gap-4 overflow-y-auto px-5 py-4"
        >
          <div className="flex shrink-0 flex-col gap-2">
            <div className="flex items-center justify-between gap-2">
              <Label htmlFor={`${id}-search`}>群成员</Label>
              <span aria-live="polite" className="text-label-sm text-muted-foreground tabular-nums">
                {people.length} 人 · {selected.length} 位 Bot
              </span>
            </div>
            <div className="relative">
              <Icon
                name="search"
                className="pointer-events-none absolute top-1/2 left-3 -translate-y-1/2 text-muted-foreground"
              />
              <Input
                type="search"
                id={`${id}-search`}
                aria-label="搜索成员或 Bot"
                placeholder="搜索成员或 Bot"
                className="pl-9"
                value={search}
                onChange={(event) => setSearch(event.target.value)}
                onKeyDown={(event) => {
                  if (event.key === "Enter" && !event.nativeEvent.isComposing)
                    event.preventDefault();
                }}
              />
            </div>
            <div className="max-h-80 overflow-y-auto rounded-md border p-1">
              {query && !visiblePeople.length && !visibleBots.length && (
                <FieldHint role="status" className="px-2 py-3 text-center">
                  没有匹配的成员或 Bot
                </FieldHint>
              )}
              {!query && (
                <div className="flex min-h-9 items-center justify-between gap-2 px-2">
                  <Label htmlFor={`${id}-people`}>团队全员（含新成员）</Label>
                  <Switch
                    id={`${id}-people`}
                    checked={!userIds}
                    onCheckedChange={(all) =>
                      selectPeople(all ? null : current ? people.map((p) => p.id) : [meId])
                    }
                  />
                </div>
              )}
              {!query && userIds === undefined && !!current?.excludedUserIds?.length && (
                <div className="flex items-center justify-between px-2">
                  <FieldHint>{current.excludedUserIds.length} 人已退出</FieldHint>
                  <Button variant="ghost" size="sm" onClick={() => selectPeople(null)}>
                    重新邀请全员
                  </Button>
                </div>
              )}
              <div className="flex flex-col empty:hidden">
                <RosterRows
                  entries={visiblePeople}
                  selected={people.map((p) => p.id)}
                  locked={current ? undefined : meId}
                  onChange={selectPeople}
                />
              </div>
              {!query && (
                <div className="mt-1 flex min-h-10 items-center justify-between gap-2 border-t px-2 pt-1">
                  <Label htmlFor={`${id}-bots`}>全部 Bot（含新建的 Bot）</Label>
                  <Switch
                    id={`${id}-bots`}
                    checked={!botIds}
                    onCheckedChange={(all) => selectBots(all ? undefined : [])}
                  />
                </div>
              )}
              {bots.length ? (
                <RosterRows
                  entries={visibleBots}
                  selected={selected.map((b) => b.id)}
                  onChange={selectBots}
                />
              ) : (
                !query && <FieldHint className="px-2 py-1">团队还没有 Bot</FieldHint>
              )}
            </div>
            {removed && (
              <FieldHint className="text-attention">移出的 Bot 会停止在群里处理的任务。</FieldHint>
            )}
          </div>
          <div className="flex shrink-0 flex-col gap-1.5">
            <Label htmlFor={`${id}-name`}>群聊名称{!current && "（选填）"}</Label>
            <Input
              id={`${id}-name`}
              value={name}
              placeholder={current ? undefined : suggested}
              aria-invalid={Boolean(nameProblem)}
              aria-describedby={nameProblem ? `${id}-name-error` : undefined}
              onChange={(event) => {
                const value = event.target.value;
                setNameEdit(
                  value === current?.name ? undefined : { base: current?.name ?? "", value },
                );
                save.reset();
              }}
            />
            {nameProblem && (
              <FieldHint id={`${id}-name-error`} error>
                {nameProblem}
              </FieldHint>
            )}
          </div>
          {(!botIds || !!selected.length) && (
            <div className="flex shrink-0 flex-col gap-1.5">
              <Label htmlFor={`${id}-reply`}>Bot 接话方式</Label>
              <Select
                value={lead || reply === "auto" ? reply : "mention"}
                disabled={save.pending || conflict}
                onValueChange={(value) => {
                  setBotEdits({ base: current, ids: botIds, reply: value });
                  save.reset();
                }}
              >
                <SelectTrigger id={`${id}-reply`}>
                  <SelectValue />
                </SelectTrigger>
                <SelectContent className="w-(--radix-select-trigger-width)">
                  <SelectItem value="auto">自动接话</SelectItem>
                  <SelectItem value="mention">仅点名或引用</SelectItem>
                  {selected.map((bot) => (
                    <SelectItem
                      key={bot.id}
                      value={`lead:${bot.id}`}
                      className="[&>span:first-child]:truncate"
                    >
                      负责人 · {bot.name}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
              {reply === "auto" && (
                <FieldHint>
                  未点名或引用时，可能调用模型判断是否需要 Bot 回答，计入模型用量。
                </FieldHint>
              )}
              {lead && <FieldHint>未点名或引用时，由负责人回答。</FieldHint>}
            </div>
          )}
        </fieldset>
        <DialogFooter className="flex-col border-t px-5 pt-3 pb-4">
          {conflict && (
            <div className="flex items-center justify-between gap-2">
              <FieldHint error role="alert">
                {nameConflict ? (botConflict ? "群名和 Bot 设置" : "群名") : "Bot 设置"}
                已变更，请刷新后核对。
              </FieldHint>
              <Button
                variant="outline"
                size="sm"
                disabled={save.pending}
                onClick={() => {
                  if (nameConflict) setNameEdit(undefined);
                  if (botConflict) setBotEdits(undefined);
                  save.reset();
                }}
              >
                刷新设置
              </Button>
            </div>
          )}
          {!conflict && (save.error || (!nameProblem && problem)) && (
            <FieldHint error role="alert" className="wrap-anywhere">
              {save.error ?? problem}
            </FieldHint>
          )}
          <div className="flex gap-2">
            <Button variant="outline" disabled={save.pending} className="flex-1" onClick={onClose}>
              取消
            </Button>
            <Button type="submit" className="flex-1" disabled={saveDisabled}>
              {save.pending
                ? current
                  ? "正在保存"
                  : "正在创建"
                : current
                  ? "保存更改"
                  : "创建群聊"}
            </Button>
          </div>
        </DialogFooter>
      </form>
    </DialogContent>
  );
}

/** 打开时再读两份名单；创建或修改成功后关闭，失败留在原处。 */
export function GroupChatSettingsDialog({
  open,
  onOpenChange,
  bots,
  members,
  meId,
  mode,
  trigger,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  bots: GroupChatBots;
  members: GroupChatMembers;
  meId: string;
  mode: Mode;
  trigger?: ReactElement;
}) {
  const missing = !("data" in members) ? members : !("data" in bots) ? bots : undefined;
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      {trigger && <DialogTrigger asChild>{trigger}</DialogTrigger>}
      {open &&
        ("data" in members && "data" in bots ? (
          <GroupChatForm
            bots={bots.data}
            members={members.data}
            meId={meId}
            mode={mode}
            onClose={() => onOpenChange(false)}
          />
        ) : (
          <DialogContent aria-describedby={undefined}>
            <DialogTitle>{mode.kind === "edit" ? "管理群聊" : "新建群聊"}</DialogTitle>
            {missing?.error ? (
              <div className="flex flex-wrap items-center gap-2">
                <FieldHint error role="alert">
                  {missing.error}
                </FieldHint>
                <Button size="sm" variant="outline" onClick={missing.onRetry}>
                  重试
                </Button>
              </div>
            ) : (
              <FieldHint role="status" className="flex items-center gap-2">
                <WorkingDots /> 正在读取成员名单
              </FieldHint>
            )}
          </DialogContent>
        ))}
    </Dialog>
  );
}
