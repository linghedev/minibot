/**
 * 在对话和详情里为 Bot 选择机器。共用外框的机器列表和换机操作，群聊把焦点还给发起操作的那份草稿。
 * 首次选择可以直接生效。换机涉及团队后续的任务，确认时按 id 重新检查目标是否还在线。
 */
import { useState } from "react";
import { Link } from "react-router";
import type { Bot, Machine } from "@minibot/protocol/api";
import { MachineLoadStatus } from "./machine-select.tsx";
import { useChatEntry } from "#components/chat/session.tsx";
import { Icon } from "#components/graphics/icon.tsx";
import { OnlineBadge } from "#components/status.tsx";
import { Button } from "#components/ui/button.tsx";
import { FieldHint } from "#components/ui/input.tsx";
import { Popover, PopoverContent, PopoverTrigger } from "#components/ui/popover.tsx";
import { chatMachines, machineChoices } from "#lib/bots/machine.ts";
import type { Draft } from "#lib/chats/draft.ts";
import { usePaths } from "#lib/paths.ts";
import { formatTime } from "#lib/text/format.ts";
import { zh } from "#lib/text/spacing.ts";
import { useAction } from "#lib/use-action.ts";

type PickerLocation = "header" | "details" | "composer";
type Props = {
  bot: Bot;
  location: PickerLocation;
  draft?: Draft;
};

function triggerText(
  bot: Bot,
  location: PickerLocation,
  current: Machine | undefined,
  available: boolean,
) {
  if (location !== "composer" && current) {
    const detail = location === "details" ? current.os : "在线";
    return `${current.name} · ${current.online ? detail : "离线"}`;
  }
  if (!available) return "查看机器";
  if (!bot.machineId) return zh`为${bot.name}选择机器`;
  return current ? "切换机器" : zh`为${bot.name}切换机器`;
}

/** 输入框传入当前草稿，群聊中只修改对应的 Bot。其他成员换走 Bot 时，关闭旧的确认。 */
export function MachinePicker(props: Props) {
  const { machines, machineError, onRetryMachines, onMoveBot, get } = useChatEntry();
  if (!machines) return <MachineLoadStatus error={machineError} onRetry={onRetryMachines} />;
  return (
    <Picker
      key={props.bot.machineId}
      {...props}
      machines={machines}
      onMove={(id) => onMoveBot(props.bot.id, id)}
      draft={props.draft ?? get(props.bot.chatId).draft}
    />
  );
}

function Picker({
  bot,
  location,
  machines,
  draft,
  onMove,
}: Props & {
  machines: readonly Machine[];
  draft: Draft;
  onMove: (id: string) => Promise<unknown> | void;
}) {
  const paths = usePaths();
  const [open, setOpen] = useState(false);
  const [targetId, setTargetId] = useState<string>();
  const move = useAction(onMove);
  const { current, available, direct, canChoose } = chatMachines(machines, bot);
  const target = targetId ? machines.find((m) => m.id === targetId) : undefined;
  const header = location === "header";
  const composer = location === "composer";
  const changeOpen = (next: boolean) => {
    if (move.pending) return;
    setOpen(next);
    setTargetId(undefined);
    move.reset();
  };
  const apply = async (machine: Machine) => {
    if (move.pending || !canChoose(machine)) return;
    if (await move.run(machine.id)) {
      setOpen(false);
      draft.requestFocus();
    }
  };

  const label = triggerText(bot, location, current, available);
  if (!composer && current?.online && (machines.length === 1 || bot.running)) {
    return (
      <span
        className="flex min-w-0 max-w-full items-center gap-1 text-label-md text-muted-foreground"
        title={bot.running ? "正在执行任务，暂时不能换机器" : current.name}
      >
        <Icon name="machine" className="shrink-0" />
        <span className="truncate">{label}</span>
        {!header && bot.running && <span className="shrink-0">· 正在执行任务</span>}
      </span>
    );
  }
  if (!machines.length)
    return (
      <>
        <span>团队还没有机器</span>
        <Button asChild variant="outline" size="sm">
          <Link to={paths.machines}>查看机器</Link>
        </Button>
      </>
    );
  if (direct)
    return (
      <>
        <Button
          variant="outline"
          size="sm"
          className="max-w-full"
          disabled={move.pending}
          onClick={() => void apply(direct)}
        >
          <Icon name="machine" />
          <span className="truncate">
            {move.pending ? "正在选择" : zh`让${bot.name}使用${direct.name}`}
          </span>
        </Button>
        {move.error && (
          <FieldHint error role="alert">
            {move.error}
          </FieldHint>
        )}
      </>
    );

  const choices = open && !targetId ? machineChoices(machines) : [];
  const first = choices.find(canChoose);
  return (
    <>
      {composer && (!available || current) && (
        <span className="max-w-full truncate">
          {bot.name} · {current ? zh`${current.name}离线` : "没有在线的机器"}
        </span>
      )}
      <Popover open={open} onOpenChange={changeOpen}>
        <PopoverTrigger asChild>
          <Button
            variant={composer ? "outline" : "ghost"}
            size="sm"
            className="min-w-0 max-w-full"
            disabled={bot.running}
            aria-label={
              !composer && current ? zh`为${bot.name}选择机器，当前为${label}` : undefined
            }
          >
            <Icon name="machine" />
            <span className="truncate">{label}</span>
            <Icon name="chevron-down" />
          </Button>
        </PopoverTrigger>
        <PopoverContent
          align={header ? "start" : "center"}
          side={composer ? "top" : "bottom"}
          sideOffset={8}
          collisionPadding={12}
          aria-label={zh`为${bot.name}选择机器`}
          className="max-h-(--radix-popover-content-available-height) w-88 max-w-(--radix-popover-content-available-width) overflow-y-auto overscroll-contain p-1.5"
        >
          <div className="flex items-center justify-between gap-2 py-1 pr-1 pl-2.5">
            <p className="text-label-lg font-semibold wrap-anywhere">
              {target ? zh`把${bot.name}换到${target.name}？` : "团队的机器"}
            </p>
            <Button
              variant="ghost"
              size="icon-sm"
              aria-label="关闭"
              disabled={move.pending}
              onClick={() => changeOpen(false)}
            >
              <Icon name="close" />
            </Button>
          </div>
          {targetId ? (
            <div className="flex flex-col gap-3 p-2.5">
              <p className="text-body-sm text-muted-foreground">
                {!target
                  ? "这台机器已移除，请重新选择。"
                  : !target.online
                    ? "这台机器已离线，请重新选择。"
                    : zh`切换后，${bot.name}会在新机器上处理全团队的请求和例行任务。原机器上的文件不会转移。`}
              </p>
              <div className="flex justify-end gap-2">
                <Button
                  variant="outline"
                  autoFocus
                  disabled={move.pending}
                  onClick={() => {
                    setTargetId(undefined);
                    move.reset();
                  }}
                >
                  返回
                </Button>
                {target && (
                  <Button
                    className="max-w-2/3"
                    disabled={!canChoose(target) || move.pending}
                    onClick={() => void apply(target)}
                  >
                    <span className="truncate">
                      {move.pending ? "正在切换" : zh`换到${target.name}`}
                    </span>
                  </Button>
                )}
              </div>
            </div>
          ) : (
            <>
              {choices.map((m) => (
                <button
                  key={m.id}
                  type="button"
                  autoFocus={m === first}
                  disabled={!canChoose(m) || move.pending}
                  className="flex min-h-11 w-full cursor-pointer items-center gap-2 rounded-sm px-2.5 py-1 text-left text-body-sm hover:bg-accent focus-visible:bg-accent disabled:cursor-default disabled:text-muted-foreground disabled:hover:bg-transparent"
                  onClick={() => (bot.machineId ? setTargetId(m.id) : void apply(m))}
                >
                  <Icon name="machine" className="shrink-0 text-muted-foreground" />
                  <span className="min-w-0 flex-1 wrap-anywhere">
                    <span className="font-medium">{m.name}</span>
                    <span className="ml-2 text-label-sm text-muted-foreground">
                      {available ? m.os : zh`最后在线 ${formatTime(m.lastSeenAt)}`}
                    </span>
                  </span>
                  {m.id === bot.machineId && (
                    <span className="shrink-0 text-label-sm text-muted-foreground">当前</span>
                  )}
                  <OnlineBadge online={m.online} />
                </button>
              ))}
              <div className="mx-1 mt-1 border-t px-1.5 pt-2.5 pb-1.5 text-label-sm text-muted-foreground wrap-anywhere">
                {!available ? (
                  <Link className="hover:underline" to={paths.machines}>
                    管理机器
                  </Link>
                ) : move.pending ? (
                  "正在选择机器"
                ) : (
                  zh`选择对全团队生效，也适用于${bot.name}的例行任务。`
                )}
              </div>
            </>
          )}
          {move.error && (
            <FieldHint error role="alert" className="p-2">
              {move.error}
            </FieldHint>
          )}
        </PopoverContent>
      </Popover>
      {bot.running && (
        <span className="text-label-sm text-muted-foreground">正在执行任务，暂时不能换机器。</span>
      )}
    </>
  );
}
