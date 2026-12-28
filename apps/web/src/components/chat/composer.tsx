/**
 * 对话底部的输入框（DESIGN.md「输入框」「输入框里的附件」两条）：胶囊形，回车发送、Shift + 回车换行，输入 `@` 提及成员或 Bot、`/` 选技能；
 * 对话底部的输入框（DESIGN.md「输入框」「输入框里的附件」两条）：胶囊形，回车发送、Shift + 回车换行，输入 `@` 提及 Bot、`/` 选指令和技能；
 * 左边的按钮附上文件，也可以把文件拖进对话区、在输入框里粘贴图片（D7）。
 * 用输入法打中文时，选字的回车不算发送。@ 的识别和替换在 `composer.logic.ts`，草稿和上传由 `lib/chats/draft.ts` 管理。
 * 发送成功后才清空文字和附件；失败时原因显示在输入框上面，写的内容和附件都留着，可以直接再发。
 *
 * - 附件选好就开始上传，每个一个 `AbortController`：移除还在传的附件时中止它。上传的结果回来时附件已经被移除了的，什么都不改。
 * - 拖放的范围是整个对话区：输入框往上找带 `data-drop-zone` 的元素（`ChatPane` 的最外层），在它上面监听拖放、盖上提示。
 *   这是和 React 之外的 DOM 同步，所以写在 `useEffect` 里。
 */
import { useOpenReplies } from "#components/canned-replies.tsx";
import {
  type ClipboardEvent,
  useContext,
  type KeyboardEvent,
  useEffect,
  useEffectEvent,
  useId,
  useLayoutEffect,
  useMemo,
  useSyncExternalStore,
  useRef,
  useState,
} from "react";
import { expandShortcut, shortcuts } from "./shortcuts.logic.ts";
import { ShortcutDialog, useShortcuts } from "./shortcuts.tsx";
import { RoleDirectory } from "#lib/roles/context.ts";
import { zh } from "#lib/text/spacing.ts";
import { roleWarning, skillCommand } from "@minibot/protocol/api";
import { availabilityText, useCurrentMembers } from "#lib/account/availability.ts";
import { findMentions } from "@minibot/protocol/api";
import { messageReference, type Message } from "@minibot/protocol/api";
import { Link } from "react-router";
import { ComparisonDialog } from "./comparison.tsx";
import { ScheduledDialog } from "./scheduled.tsx";
import { ChatCovered } from "./chat-pane.tsx";
import type { ConversationDirectory } from "./conversation.tsx";
import { usePaths } from "#lib/paths.ts";
import { createPortal } from "react-dom";
import { AttachmentChip, DropOverlay } from "./attachments.tsx";
import { TaskDevicePicker, TaskDeviceSummary } from "#components/devices/task-picker.tsx";
import { workspaceStatus } from "#lib/bots/workspace.ts";
import { taskDeviceProblem, taskDevices } from "#lib/devices/targets.ts";
import { useAction } from "#lib/use-action.ts";
import { Icon } from "#components/graphics/icon.tsx";
import { Button } from "#components/ui/button.tsx";
import {
  canSend,
  messageProblem,
  type PendingAttachment,
  pasteName,
  type Uploader,
} from "#lib/chats/attachments.ts";
import { createDraft, type Draft, type Send } from "#lib/chats/draft.ts";
import {
  unavailableRecipients,
  activeMention,
  applyMention,
  activeSkill,
  applySkill,
  composerRecipients,
  mentionChoices,
  skillChoices,
} from "./composer.logic.ts";
import {
  ComposerSuggestions,
  type MentionCandidate,
  type Suggestion,
} from "./composer-suggestions.tsx";

/** `@` 列表里的一项，由对话页面传入。 */
export type { MentionCandidate } from "./composer-suggestions.tsx";

/**
 * 输入框。
 * @param props.candidates 可以 @ 的对象；不给时输入 `@` 不弹列表
 * @param props.leadBotId 群聊没有点名时，用这个 Bot 判断工作环境和可用技能
 * @param props.mentionAll 是否允许一次插入多个候选的真实名称；只有候选数量合适时才显示
 * @param props.onSend 发送的文字（已去掉首尾空白）和附件的文件 id（按附上的顺序）；文字和附件至少有一样。
 *   请求失败时保留草稿并在原地显示原因
 * @param props.draft 来自当前对话的草稿，设计稿单独展示输入框时可省略
 * @param props.upload 上传一个附件：正式页面给 `uploadFile`，设计稿给假的
 * @param props.initial 一开始就有的待发送附件，设计稿用来展示各种状态
 */
export function Composer({
  placeholder,
  candidates = [],
  leadBotId,
  mentionAll,
  messages,
  draft: shared,
  dir,
  botId,
  running,
  onSend,
  upload,
  initial = [],
}: {
  placeholder: string;
  candidates?: readonly MentionCandidate[];
  leadBotId?: string | undefined;
  mentionAll?: boolean | undefined;
  messages?: readonly Message[];
  draft?: Draft;
  onSend: Send;
  dir?: ConversationDirectory;
  botId?: string;
  running?: ReadonlySet<string>;
  upload: Uploader;
  initial?: readonly PendingAttachment[];
}) {
  const replies = useOpenReplies();
  const [draft] = useState(() => shared ?? createDraft(initial));
  useEffect(() => (shared ? undefined : draft.dispose), [draft, shared]);
  const {
    value,
    attached,
    notices,
    pending,
    error,
    unconfirmed,
    reference: selected,
    action,
    review,
    deviceTargets,
  } = useSyncExternalStore(draft.subscribe, draft.snapshot);
  const source = selected && messages?.find((m) => m.id === selected.id);
  const reference = source?.revision ? messageReference(source) : selected;
  const [dropZone, setDropZone] = useState<HTMLElement | null>(null);
  const [dragging, setDragging] = useState(false);
  const picker = useRef<HTMLInputElement>(null);
  const [caret, setCaret] = useState<number | null>(null);
  const [focused, setFocused] = useState(false);
  const [composing, setComposing] = useState(false);
  const [highlight, setHighlight] = useState(0);
  const [dismissed, setDismissed] = useState<{ start: number; value: string }>();
  const area = useRef<HTMLTextAreaElement>(null);
  const confirm = useRef<HTMLButtonElement>(null);
  const listId = useId();
  const paths = usePaths();
  const refresh = useAction(async (botIds: readonly string[]) => {
    await dir?.refreshWorkspace(botIds);
    draft.requestFocus();
  });
  const covered = useContext(ChatCovered);
  useEffect(() => {
    if (covered || !draft.takeFocus()) return;
    // 等抽屉和下拉菜单归还焦点，再把光标放在刚填入的文字之后。
    setTimeout(() => {
      const input = area.current;
      if (!input) return;
      input.focus({ preventScroll: true });
      input.setSelectionRange(input.value.length, input.value.length);
      setCaret(input.value.length);
    }, 0);
  });

  const personal = useShortcuts(dir?.meId);
  const [managing, setManaging] = useState(false);
  const commands = useMemo(() => shortcuts(personal.saved), [personal.saved]);
  const bots = dir
    ? [...dir.bots.values()]
    : candidates.map((c) => ({ id: c.botId, name: c.name }));
  const commandBots = botId ? [] : bots;
  const command = expandShortcut(value.trim(), commandBots, commands);
  const text = command?.text ?? value.trim();
  const { targets, issue, outside } = composerRecipients(text, bots, {
    botId,
    leadBotId,

    members: new Set(candidates.map((c) => c.botId)),
  });
  const roles = useContext(RoleDirectory);
  const warnings = roles.flatMap((entry) => {
    if (entry.kind !== "bot" || !targets.includes(entry.id)) return [];
    const task = text.replaceAll("@" + entry.name, "").trim();
    if (!task || /找谁|谁负责|哪个\s*bot|[?？]$/i.test(task)) return [];
    const warning = roleWarning(entry, task);
    return warning ? [{ id: entry.id, name: entry.name, warning }] : [];
  });
  const suggesting = focused && !covered && !composing && caret !== null;
  const people = useCurrentMembers(
    dir ? [...dir.members.values()].filter((m) => m.id !== dir.meId) : [],
  );
  const unavailable = unavailableRecipients(
    text,
    people,
    reference?.author.kind === "member" ? reference.author.id : undefined,
  );
  const names = [...candidates, ...people];
  const mention = suggesting && names.length ? activeMention(value, caret, names) : undefined;
  const slash = suggesting ? activeSkill(value, caret, commandBots) : undefined;
  const active = mention ?? slash;
  const skills =
    dir?.pi && (slash || managing || value.includes("/"))
      ? skillChoices(
          dir.skills ?? [],
          dir.pi,
          targets.map((id) => dir.bots.get(id) ?? { id }),
        )
      : [];
  const requested = skills.length ? skillCommand(value.trim(), commandBots) : undefined;
  const skill = command ? undefined : skills.find((s) => s.name === requested);
  const matches: Suggestion[] = [];
  if (mention) {
    const choices = mentionChoices(candidates, mention.query, mentionAll);
    const assigning = value.slice(0, mention.start).endsWith("指派给 ");
    const humanChoices = mentionChoices(people, mention.query, false);
    if (!assigning) {
      matches.push(...choices.matches.map((c) => ({ ...c, kind: "bot" as const })));
      if (choices.everyone) matches.push({ kind: "all", names: choices.everyone });
    }
    matches.push(...humanChoices.matches.map((m) => ({ ...m, kind: "member" as const })));
  } else if (slash) {
    const query = slash.query.toLowerCase();
    const explicit = value.startsWith("/skill:", slash.start);
    const choices = [
      ...(explicit ? [] : commands),
      ...skills.map((s) =>
        explicit || commands.some((c) => c.name === s.name) ? { ...s, name: "skill:" + s.name } : s,
      ),
    ];
    matches.push(
      ...choices
        .filter(
          (c) =>
            c.name.toLowerCase().includes(query) || c.description.toLowerCase().includes(query),
        )
        .toSorted(
          (a, b) => Number(b.name.toLowerCase() === query) - Number(a.name.toLowerCase() === query),
        )
        .map((c) => ({ ...c, kind: "skill" as const })),
    );
    if (dir?.meId && !explicit && (!query || "我的指令".includes(query)))
      matches.push({ kind: "manage" });
  }
  const open = Boolean(
    active &&
    (mention || matches.length) &&
    !(dismissed?.start === active.start && dismissed.value === value),
  );
  const current = Math.min(highlight, matches.length - 1);

  const selection = useRef<number | null>(null);
  // React 写入草稿后立即恢复光标。推迟到下一帧可能把正在输入的参数插回命令中间。
  useLayoutEffect(() => {
    if (selection.current === null) return;
    area.current?.setSelectionRange(selection.current, selection.current);
    selection.current = null;
  });
  const trackCaret = (input: HTMLTextAreaElement) => {
    const next = input.selectionStart === input.selectionEnd ? input.selectionStart : null;
    if (next !== caret) setHighlight(0);
    setCaret(next);
  };
  const pick = (choice: Suggestion) => {
    if (!active || caret === null) return;
    if (choice.kind === "manage") {
      setManaging(true);
      setDismissed({ start: active.start, value });
      return;
    }
    const next =
      choice.kind === "skill"
        ? applySkill(value, caret, active, choice.name)
        : applyMention(value, caret, active, choice.kind === "all" ? choice.names : choice.name, [
            ...bots,
            ...people,
          ]);
    selection.current = next.caret;
    area.current?.focus({ preventScroll: true });
    setDismissed({ start: active.start, value: next.value });
    setHighlight(0);
    draft.change(next.value);
    setCaret(next.caret);
  };
  const attach = (files: readonly File[]) => {
    draft.attach(files, upload);
    area.current?.focus();
  };
  const onPaste = (e: ClipboardEvent<HTMLTextAreaElement>) => {
    const images = [...e.clipboardData.files].filter((file) => file.type.startsWith("image/"));
    if (images.length === 0) return;
    e.preventDefault();
    const now = new Date();
    attach(images.map((file) => new File([file], pasteName(now, file.type), { type: file.type })));
  };

  const blocked = targets.flatMap((id) => {
    const bot = dir?.bots.get(id);
    if (!dir || !bot) return [];
    if (workspaceStatus(bot) !== "ready") return [{ bot, workspace: true }];
    if (dir.unavailable.has(id) && !running?.has(id)) return [{ bot, workspace: false }];
    return [];
  });
  // 群聊里普通消息可以只说给成员听，快捷指令需要明确交给一个 Bot。
  const needsBot =
    dir && !botId && !targets.length && outside === undefined && (action || command || skill);
  const steering = targets.some((id) => running?.has(id));
  const choices = dir?.devices?.data;
  const devices = useMemo(() => choices && taskDevices(choices, !!botId), [choices, botId]);
  const deviceIssue = taskDeviceProblem(deviceTargets, devices, targets.length > 0, steering);
  const ready =
    outside === undefined &&
    !needsBot &&
    !command?.missing &&
    !(slash && open && (command || skill || value.trim() === "/")) &&
    !blocked.length &&
    !deviceIssue &&
    reference?.revision !== "recalled" &&
    canSend(text, attached);
  const outsideBot = outside === undefined ? undefined : dir?.bots.get(outside)?.name;
  const recipients = targets
    .map((id) => dir?.bots.get(id)?.name)
    .filter(Boolean)
    .join("、");
  const hasBlockedWorkspace = blocked.some((b) => b.workspace);
  const showRecipients = dir && !botId && !open && (text || attached.length > 0 || reference);
  // 写了字才说明哪里不行（如超过 20000 个字符）；什么都没写时不报「请填写消息」，只是不能发送。
  const problem = text ? messageProblem(text, attached) : undefined;
  const send = () => ready && draft.send(onSend, text);

  // 找到对话区，监听拖放。`dragenter` 和 `dragleave` 在子元素之间移动时也会成对触发，用计数判断是不是真的离开了。
  // `attach` 每次渲染都是新的函数，包成 effect event，免得每次渲染都重新挂监听。
  const onDropFiles = useEffectEvent((files: File[]) => attach(files));
  useEffect(() => {
    const zone = area.current?.closest<HTMLElement>("[data-drop-zone]") ?? null;
    setDropZone(zone);
    if (!zone) return;
    let depth = 0;
    const hasFiles = (e: DragEvent) => e.dataTransfer?.types.includes("Files") ?? false;
    const enter = (e: DragEvent) => {
      if (!hasFiles(e)) return;
      e.preventDefault();
      depth += 1;
      setDragging(true);
    };
    const over = (e: DragEvent) => {
      if (hasFiles(e)) e.preventDefault();
    };
    const leave = (e: DragEvent) => {
      if (!hasFiles(e)) return;
      depth = Math.max(0, depth - 1);
      if (depth === 0) setDragging(false);
    };
    const drop = (e: DragEvent) => {
      if (!hasFiles(e)) return;
      e.preventDefault();
      depth = 0;
      setDragging(false);
      onDropFiles([...(e.dataTransfer?.files ?? [])]);
    };
    zone.addEventListener("dragenter", enter);
    zone.addEventListener("dragover", over);
    zone.addEventListener("dragleave", leave);
    zone.addEventListener("drop", drop);
    return () => {
      zone.removeEventListener("dragenter", enter);
      zone.removeEventListener("dragover", over);
      zone.removeEventListener("dragleave", leave);
      zone.removeEventListener("drop", drop);
    };
  }, [area]);
  const onKeyDown = (e: KeyboardEvent<HTMLTextAreaElement>) => {
    if (composing || e.nativeEvent.isComposing || e.keyCode === 229) {
      if (e.key === "Escape") e.stopPropagation();
      return;
    }
    if (e.repeat && e.key === "Enter" && !e.shiftKey) {
      e.preventDefault();
      return;
    }
    if (open && matches.length && !e.shiftKey && (e.key === "ArrowDown" || e.key === "ArrowUp")) {
      e.preventDefault();
      const step = e.key === "ArrowDown" ? 1 : -1;
      setHighlight((current + step + matches.length) % matches.length);
    } else if (open && !e.shiftKey && (e.key === "Enter" || (e.key === "Tab" && matches.length))) {
      e.preventDefault();
      const choice = matches[current];
      if (choice) pick(choice);
    } else if (open && active && e.key === "Escape") {
      e.preventDefault();
      e.stopPropagation();
      setDismissed({ start: active.start, value });
    } else if (e.key === "Enter" && !e.shiftKey) {
      e.preventDefault();
      if (review) confirm.current?.focus();
      else void send();
    }
  };

  return (
    <div className="relative">
      {managing && dir?.meId && (
        <ShortcutDialog
          key={dir.meId}
          {...personal}
          skills={skills.map((s) => s.name)}
          close={() => {
            setManaging(false);
            setDismissed(undefined);
            draft.requestFocus();
          }}
        />
      )}
      {blocked.length > 0 && !open && (
        <div role="status" className="mb-2 flex max-h-32 flex-col gap-1 overflow-auto">
          {blocked.map(({ bot, workspace }) => (
            <div
              key={bot.id}
              className="flex flex-wrap items-center justify-center gap-x-2 px-2 text-label-md text-muted-foreground"
            >
              {workspace ? (
                <>
                  <span>{!botId && `${bot.name} · `}工作环境暂不可用</span>
                  <Button variant="ghost" size="sm" asChild>
                    <Link to={paths.botDetails(bot.id)}>查看详情</Link>
                  </Button>
                </>
              ) : (
                <>
                  <span className="truncate">{bot.name} · 模型不可用</span>
                  <Button variant="outline" size="sm" asChild>
                    <Link to={paths.botSettings(bot.id, "model")}>选择模型</Link>
                  </Button>
                  <Button variant="ghost" size="sm" asChild>
                    <Link to={paths.setting("models")}>接入模型</Link>
                  </Button>
                </>
              )}
            </div>
          ))}
          {hasBlockedWorkspace && (
            <div className="flex flex-wrap items-center justify-center gap-2 px-2">
              <Button
                variant="outline"
                size="sm"
                disabled={refresh.pending}
                onClick={() =>
                  void refresh.run(blocked.filter((b) => b.workspace).map((b) => b.bot.id))
                }
              >
                {refresh.pending ? "正在检查…" : "重试"}
              </Button>
              {refresh.error && (
                <span role="alert" className="text-label-sm text-destructive">
                  {refresh.error}
                </span>
              )}
            </div>
          )}
        </div>
      )}
      {unavailable.length > 0 && (
        <div role="status" className="px-5 pb-2 text-label-sm text-attention wrap-anywhere">
          {unavailable.map((m) => (
            <p key={m.id}>
              {m.name} · {availabilityText(m)}
            </p>
          ))}
          <p>可能无法及时回复，仍可发送。</p>
        </div>
      )}
      {needsBot && !open && (
        <p role="status" className="px-5 pb-2 text-label-sm text-muted-foreground">
          {candidates.length ? "请在正文里 @ 要处理这条指令的 Bot。" : "请先在侧栏新建一个 Bot。"}
        </p>
      )}
      {warnings.map(({ id, name, warning }) => (
        <p key={id} role="status" className="px-5 pb-2 text-label-sm text-attention wrap-anywhere">
          {zh`${name}的`}
          {warning}
          {ready ? "，仍可发送。" : "。"}
        </p>
      ))}
      {showRecipients &&
        (outside !== undefined ? (
          <p role="status" className="px-5 pb-1.5 text-label-sm text-destructive">
            {outsideBot ? `Bot「${outsideBot}」不在这个群聊里` : "点名的 Bot 不在这个群聊里"}
          </p>
        ) : (
          !needsBot &&
          (recipients || issue) && (
            <p
              role="status"
              className="px-5 pb-1.5 text-label-sm text-muted-foreground wrap-anywhere"
            >
              {recipients
                ? `交给 ${recipients} 处理`
                : findMentions(text, people).length
                  ? "消息只发到群里。"
                  : "没有匹配的 Bot。消息只发到群里。"}
            </p>
          )
        ))}
      {error && !open && (
        <p role="alert" className="px-5 pb-2 text-label-sm text-destructive">
          {unconfirmed ? "发送未确认。再次发送原内容会继续同一次请求。" : "未发送。"}
          {error}
        </p>
      )}
      {deviceIssue && !pending && !open && (
        <p role="status" className="px-5 pb-2 text-label-sm text-attention wrap-anywhere">
          {deviceIssue}
        </p>
      )}
      {open && active && caret !== null && (
        <ComposerSuggestions
          active={active}
          area={area}
          caret={caret}
          current={current}
          listId={listId}
          matches={matches}
          mention={Boolean(mention)}
          onHighlight={setHighlight}
          onPick={pick}
          value={value}
        />
      )}
      <div className="flex flex-col gap-1.5 rounded-composer border border-input bg-card p-1.75 shadow-composer focus-within:border-ring focus-within:ring-1 focus-within:ring-ring">
        {!open && (command || skill) && (
          <div
            role="status"
            className="mx-2 max-h-32 overflow-y-auto rounded-md bg-muted px-3 py-2 text-label-md wrap-anywhere"
          >
            <div className="flex items-center justify-between gap-2">
              <span className="font-medium">
                /{command?.item.name ?? skill?.name} · {skill ? "调用技能" : "发送到当前对话"}
              </span>
              {command?.item.source === "我的" && (
                <Button size="sm" variant="ghost" onClick={() => setManaging(true)}>
                  我的指令
                </Button>
              )}
            </div>
            <p className="whitespace-pre-wrap text-muted-foreground">
              {command?.text ?? skill?.description}
            </p>
            <p className={command?.missing ? "text-attention" : "text-muted-foreground"}>
              {command?.item.hint || "可在指令后补充要求"}
            </p>
          </div>
        )}
        {action && (
          <div className="flex flex-wrap items-center gap-x-2 px-3 text-label-sm text-muted-foreground">
            <span className="font-medium text-foreground">{action}</span>
            {draft.hasSaved() && <span>原草稿已保留</span>}
            <Button
              variant="ghost"
              size="sm"
              className="ml-auto"
              disabled={pending}
              onClick={draft.cancelAction}
            >
              {draft.hasSaved() ? "恢复草稿" : "取消"}
            </Button>
            {review && (
              <span className="w-full text-attention">
                {typeof review === "string" ? review : "发送将发起新请求，请先核对已执行的操作。"}
                {reference?.hasAttachments && "原附件需重新添加。"}
              </span>
            )}
          </div>
        )}
        {reference && (
          <div className="mx-2 flex items-center gap-2 rounded-md bg-muted px-2 py-1 text-label-md text-muted-foreground">
            <span className="shrink-0 font-medium">
              引用{reference.revision === "edited" && " · 已编辑"}
            </span>
            <span className="line-clamp-2 min-w-0 flex-1 wrap-anywhere" title={reference.text}>
              {reference.revision === "recalled" ? "原消息已撤回，请取消引用" : reference.text}
            </span>
            <Button
              variant="ghost"
              size="icon-sm"
              aria-label="取消引用"
              onClick={() => draft.quote()}
            >
              <Icon name="close" />
            </Button>
          </div>
        )}
        <TaskDeviceSummary
          selected={deviceTargets}
          devices={devices}
          disabled={pending}
          onSelect={draft.selectDevices}
        />
        {attached.length > 0 && (
          <ul aria-label="待发送的附件" className="flex flex-wrap gap-1.5 px-1 pt-0.5">
            {attached.map((item) => (
              <AttachmentChip
                key={item.key}
                item={item}
                onRetry={() => draft.retry(item, upload)}
                onRemove={() => draft.remove(item)}
              />
            ))}
          </ul>
        )}
        <div className="flex items-end gap-2">
          {!botId && people.length > 0 && (
            <Button
              size="sm"
              variant="ghost"
              disabled={pending}
              onClick={() => {
                const next = (value.trimEnd() ? value.trimEnd() + "\n" : "") + "指派给 @";
                draft.change(next);
                setHighlight(0);
                setDismissed(undefined);
                draft.requestFocus();
              }}
            >
              指派
            </Button>
          )}
          <Button
            size="composer"
            variant="attach"
            aria-label="附上文件"
            onClick={() => picker.current?.click()}
          >
            <Icon name="attach" />
          </Button>
          {replies && (
            <Button
              size="composer"
              variant="attach"
              aria-label="插入常用回复"
              title="插入常用回复"
              disabled={pending}
              onClick={() => {
                const input = area.current;
                if (!input) return;
                const { selectionStart: start, selectionEnd: end } = input;
                replies({
                  insert: (body) => {
                    if (area.current !== input) return;
                    draft.change(value.slice(0, start) + body + value.slice(end));
                    requestAnimationFrame(() => {
                      input.focus();
                      input.setSelectionRange(start + body.length, start + body.length);
                      setCaret(start + body.length);
                    });
                  },
                });
              }}
            >
              <Icon name="board" />
            </Button>
          )}
          <input
            ref={picker}
            type="file"
            multiple
            hidden
            onChange={(e) => {
              attach([...(e.target.files ?? [])]);
              // 清掉选择，同一个文件移除后还能再选。
              e.target.value = "";
            }}
          />
          {dir?.devices && !steering && (
            <TaskDevicePicker
              source={dir.devices}
              selected={deviceTargets}
              devices={devices}
              disabled={pending}
              onSelect={draft.selectDevices}
            />
          )}
          <textarea
            ref={area}
            rows={1}
            value={value}
            placeholder={placeholder}
            aria-label={placeholder}
            aria-autocomplete="list"
            aria-haspopup="listbox"
            aria-description={
              !names.length
                ? "输入 / 选择指令或技能"
                : botId
                  ? "输入 / 选择指令或技能。输入 @ 提及成员或其他 Bot。"
                  : "输入 / 选择指令或技能，输入 @ 提及成员或 Bot"
            }
            aria-controls={open ? listId : undefined}
            aria-activedescendant={open && current >= 0 ? `${listId}-${current}` : undefined}
            onChange={(e) => {
              setDismissed(undefined);
              draft.change(e.target.value);
              trackCaret(e.target);
              setHighlight(0);
            }}
            onSelect={(e) => trackCaret(e.currentTarget)}
            onFocus={(e) => {
              setFocused(true);
              trackCaret(e.currentTarget);
            }}
            onBlur={() => {
              setFocused(false);
              setComposing(false);
            }}
            onCompositionStart={() => setComposing(true)}
            onCompositionEnd={(e) => {
              trackCaret(e.currentTarget);
              setComposing(false);
            }}
            onKeyDown={onKeyDown}
            onPaste={onPaste}
            className="field-sizing-content max-h-42 min-h-7 min-w-0 flex-1 resize-none bg-transparent py-1 text-body-sm outline-none placeholder:text-faint-foreground pointer-coarse:max-h-52 pointer-coarse:min-h-10 pointer-coarse:py-2 pointer-coarse:text-body-lg"
          />
          {dir?.comparison && (botId ? dir.bots.size : candidates.length) >= 2 && (
            <ComparisonDialog
              key={dir.comparison.chatId}
              controls={dir.comparison}
              bots={[...dir.bots.values()].filter(
                (b) => botId || candidates.some((c) => c.botId === b.id),
              )}
              current={botId}
              draft={value}
              onUsed={(question) => {
                if (value.trim() === question && !attached.length && !reference && !action)
                  draft.change("");
              }}
            />
          )}
          {dir?.scheduled && (
            <ScheduledDialog
              controls={dir.scheduled}
              draft={draft}
              ready={
                !review &&
                !pending &&
                !unconfirmed &&
                outside === undefined &&
                !needsBot &&
                !deviceIssue &&
                canSend(text, attached)
              }
            />
          )}
          <Button
            ref={confirm}
            variant="send"
            size={review ? "default" : "composer"}
            aria-label={review ? "确认发送" : "发送"}
            disabled={!ready || pending}
            onClick={() => void send()}
          >
            {review ? "确认发送" : <Icon name="send" />}
          </Button>
        </div>
      </div>
      {problem && (
        <p role="alert" className="px-5 pt-1.5 text-label-sm text-destructive">
          {problem}
        </p>
      )}
      {notices.length > 0 && (
        <p role="alert" className="px-5 pt-1.5 text-label-sm text-destructive">
          {notices.join(" ")}
        </p>
      )}
      {dragging && dropZone && createPortal(<DropOverlay />, dropZone)}
    </div>
  );
}
