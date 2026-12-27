/**
 * 对话底部的输入框（DESIGN.md「输入框」「输入框里的附件」两条）：胶囊形，回车发送、Shift + 回车换行，输入 `@` 提及 Bot、`/` 选技能；
 * 左边的按钮附上文件，也可以把文件拖进对话区、在输入框里粘贴图片（D7）。
 * 用输入法打中文时，选字的回车不算发送。@ 的识别和替换在 `composer.logic.ts`，草稿和上传由 `lib/chats/draft.ts` 管理。
 * 发送成功后才清空文字和附件；失败时原因显示在输入框上面，写的内容和附件都留着，可以直接再发。
 *
 * - 附件选好就开始上传，每个一个 `AbortController`：移除还在传的附件时中止它。上传的结果回来时附件已经被移除了的，什么都不改。
 * - 拖放的范围是整个对话区：输入框往上找带 `data-drop-zone` 的元素（`ChatPane` 的最外层），在它上面监听拖放、盖上提示。
 *   这是和 React 之外的 DOM 同步，所以写在 `useEffect` 里。
 */
import {
  type ClipboardEvent,
  useContext,
  type KeyboardEvent,
  useEffect,
  useEffectEvent,
  useId,
  useLayoutEffect,
  useSyncExternalStore,
  useRef,
  useState,
} from "react";
import { findMentions, skillCommand } from "@minibot/protocol/api";
import { Link } from "react-router";
import { ChatCovered } from "./chat-pane.tsx";
import type { ConversationDirectory } from "./conversation.tsx";
import { usePaths } from "#lib/paths.ts";
import { createPortal } from "react-dom";
import { AttachmentChip, DropOverlay } from "./attachments.tsx";
import { MachinePicker } from "#components/bots/machine-picker.tsx";
import { BotAvatar } from "#components/graphics/bot-avatar.tsx";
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
  activeMention,
  applyMention,
  activeSkill,
  applySkill,
  skillChoices,
} from "./composer.logic.ts";
import { cn } from "#lib/utils.ts";

/** `@` 列表里的一项：一个 Bot，`detail` 是它所在的机器。 */
export type MentionCandidate = { name: string; botId: string; detail: string; online: boolean };

/**
 * 输入框。
 * @param props.candidates 可以 @ 的对象；不给时输入 `@` 不弹列表（Bot 自己的对话里不用 @）
 * @param props.onSend 发送的文字（已去掉首尾空白）和附件的文件 id（按附上的顺序）；文字和附件至少有一样。
 *   请求失败时保留草稿并在原地显示原因
 * @param props.draft 来自当前对话的草稿，设计稿单独展示输入框时可省略
 * @param props.upload 上传一个附件：正式页面给 `uploadFile`，设计稿给假的
 * @param props.initial 一开始就有的待发送附件，设计稿用来展示各种状态
 */
export function Composer({
  placeholder,
  candidates = [],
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
  draft?: Draft;
  onSend: Send;
  dir?: ConversationDirectory;
  botId?: string;
  running?: ReadonlySet<string>;
  upload: Uploader;
  initial?: readonly PendingAttachment[];
}) {
  const [draft] = useState(() => shared ?? createDraft(initial));
  useEffect(() => (shared ? undefined : draft.dispose), [draft, shared]);
  const { value, attached, notices, pending, error, reference, action, review } =
    useSyncExternalStore(draft.subscribe, draft.snapshot);
  const [dropZone, setDropZone] = useState<HTMLElement | null>(null);
  const [dragging, setDragging] = useState(false);
  const picker = useRef<HTMLInputElement>(null);
  const [caret, setCaret] = useState(0);
  const [highlight, setHighlight] = useState(0);
  // Esc 关闭本次补全，继续输入时重新显示。
  const [dismissedAt, setDismissedAt] = useState(-1);
  const area = useRef<HTMLTextAreaElement>(null);
  const confirm = useRef<HTMLButtonElement>(null);
  const listId = useId();
  const paths = usePaths();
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

  const text = value.trim();
  const targets = botId
    ? [botId]
    : dir && text.includes("@")
      ? findMentions(text, [...dir.bots.values()])
      : [];
  const mention = candidates.length ? activeMention(value, caret) : undefined;
  const slash = activeSkill(value, caret, candidates);
  const active = mention ?? slash;
  const choices =
    slash && dir?.pi
      ? skillChoices(
          dir.skills ?? [],
          dir.pi,
          targets.map((id) => dir.bots.get(id) ?? { id }),
        )
      : [];
  const query = active?.query.toLowerCase() ?? "";
  const matches = mention
    ? candidates.filter((c) => c.name.toLowerCase().includes(query)).slice(0, 8)
    : choices
        .filter((c) => c.name.includes(query) || c.description.toLowerCase().includes(query))
        .toSorted((a, b) => Number(b.name === query) - Number(a.name === query));
  const open = Boolean(active && matches.length && dismissedAt !== active.start);
  const current = Math.min(highlight, matches.length - 1);
  useEffect(() => {
    if (open) document.getElementById(`${listId}-${current}`)?.scrollIntoView({ block: "nearest" });
  }, [open, current, listId]);

  const selection = useRef<number | null>(null);
  // React 写入草稿后立即恢复光标。推迟到下一帧可能把正在输入的参数插回命令中间。
  useLayoutEffect(() => {
    if (selection.current === null) return;
    area.current?.setSelectionRange(selection.current, selection.current);
    selection.current = null;
  });
  const pick = (name: string) => {
    if (!active) return;
    const next = slash
      ? applySkill(value, caret, slash, name)
      : applyMention(value, caret, active, name);
    selection.current = next.caret;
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
    if (!bot.machineId || dir.offline.has(id)) return [{ bot, machine: true }];
    if (dir.unavailable.has(id) && !running?.has(id)) return [{ bot, machine: false }];
    return [];
  });
  // 群聊里普通消息可以只说给成员听，快捷指令需要明确交给一个 Bot。
  const requested = !botId && !targets.length ? skillCommand(text, candidates) : undefined;
  const needsBot =
    dir &&
    !botId &&
    !targets.length &&
    (action ||
      (requested &&
        dir.pi &&
        skillChoices(dir.skills ?? [], dir.pi, []).some((s) => s.name === requested)));
  const ready = !needsBot && !blocked.length && canSend(text, attached);
  // 写了字才说明哪里不行（如超过 20000 个字符）；什么都没写时不报「请填写消息」，只是不能发送。
  const problem = text ? messageProblem(text, attached) : undefined;
  const send = () => ready && draft.send(onSend);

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
    if (e.nativeEvent.isComposing || e.keyCode === 229) return;
    if (open && (e.key === "ArrowDown" || e.key === "ArrowUp")) {
      e.preventDefault();
      const step = e.key === "ArrowDown" ? 1 : -1;
      setHighlight((current + step + matches.length) % matches.length);
    } else if (open && !e.shiftKey && (e.key === "Enter" || e.key === "Tab")) {
      e.preventDefault();
      pick(matches[current]!.name);
    } else if (open && e.key === "Escape") {
      e.preventDefault();
      setDismissedAt(active!.start);
    } else if (e.key === "Enter" && !e.shiftKey) {
      e.preventDefault();
      if (review) confirm.current?.focus();
      else void send();
    }
  };

  return (
    <div className="relative">
      {blocked.length > 0 && !open && (
        <div role="status" className="mb-2 flex max-h-32 flex-col gap-1 overflow-auto">
          {blocked.map(({ bot, machine }) => (
            <div
              key={bot.id}
              className="flex flex-wrap items-center justify-center gap-x-2 px-2 text-label-md text-muted-foreground"
            >
              {machine ? (
                <MachinePicker bot={bot} location="composer" draft={draft} />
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
        </div>
      )}
      {needsBot && !open && (
        <p role="status" className="px-5 pb-2 text-label-sm text-muted-foreground">
          {candidates.length ? "请在正文里 @ 要处理这条指令的 Bot。" : "请先在侧栏新建一个 Bot。"}
        </p>
      )}
      {error && !open && (
        <p role="alert" className="px-5 pb-2 text-label-sm text-destructive">
          发送未确认。请先核对对话，避免重复发送。{error}
        </p>
      )}
      {open && (
        <ul
          id={listId}
          role="listbox"
          aria-label={slash ? "可用技能" : "可以 @ 的 Bot"}
          className={cn(
            "absolute bottom-full left-0 z-10 mb-2 max-h-64 max-w-full overflow-y-auto overscroll-contain rounded-lg border bg-popover p-1 shadow-popover",
            slash ? "w-96" : "w-72",
          )}
        >
          {matches.map((c, i) => (
            <li
              key={c.name}
              id={`${listId}-${i}`}
              role="option"
              aria-selected={i === current}
              // 鼠标按下时保留光标，等点击才选中，触屏滚动列表时不误选。
              onMouseDown={(e) => e.preventDefault()}
              onClick={() => pick(c.name)}
              onMouseEnter={() => setHighlight(i)}
              className={cn(
                "flex min-h-11 cursor-pointer items-center gap-2.5 rounded-sm px-2 py-1.5",
                i === current && "bg-accent",
              )}
            >
              {"botId" in c ? (
                <>
                  <BotAvatar id={c.botId} size={24} mood={c.online ? "idle" : "offline"} />
                  <span className="min-w-0 flex-1 truncate text-label-lg">{c.name}</span>
                  <span className="text-label-sm text-muted-foreground">
                    {c.online ? c.detail : `${c.detail} · 离线`}
                  </span>
                </>
              ) : (
                <>
                  <Icon name="skill" className="shrink-0 text-muted-foreground" />
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-label-lg">/{c.name}</span>
                    <span className="line-clamp-2 text-label-sm text-muted-foreground wrap-anywhere">
                      {c.description}
                    </span>
                  </span>
                  <span className="shrink-0 text-label-sm text-muted-foreground">{c.source}</span>
                </>
              )}
            </li>
          ))}
        </ul>
      )}
      <div className="flex flex-col gap-1.5 rounded-composer border border-input bg-card p-1.75 shadow-composer focus-within:border-ring focus-within:ring-1 focus-within:ring-ring">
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
                发送将发起新请求，请先核对已执行的操作。
                {reference?.hasAttachments && "原附件需重新添加。"}
              </span>
            )}
          </div>
        )}
        {reference && (
          <div className="mx-2 flex items-center gap-2 rounded-md bg-muted px-2 py-1 text-label-md text-muted-foreground">
            <span className="shrink-0 font-medium">引用</span>
            <span className="line-clamp-2 min-w-0 flex-1 wrap-anywhere" title={reference.text}>
              {reference.text}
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
          <Button
            size="composer"
            variant="attach"
            aria-label="附上文件"
            onClick={() => picker.current?.click()}
          >
            <Icon name="attach" />
          </Button>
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
          <textarea
            ref={area}
            rows={1}
            value={value}
            placeholder={placeholder}
            aria-label={placeholder}
            role="combobox"
            aria-autocomplete="list"
            aria-expanded={open}
            aria-description={
              candidates.length ? "输入 / 选择技能，输入 @ 提及 Bot" : "输入 / 选择技能"
            }
            aria-controls={open ? listId : undefined}
            aria-activedescendant={open ? `${listId}-${current}` : undefined}
            onChange={(e) => {
              setDismissedAt(-1);
              draft.change(e.target.value);
              setCaret(e.target.selectionStart);
              setHighlight(0);
            }}
            onSelect={(e) => setCaret(e.currentTarget.selectionStart)}
            onBlur={() => {
              if (active) setDismissedAt(active.start);
            }}
            onKeyDown={onKeyDown}
            onPaste={onPaste}
            className="field-sizing-content max-h-42 min-h-7 min-w-0 flex-1 resize-none bg-transparent py-1 text-body-sm outline-none placeholder:text-faint-foreground pointer-coarse:max-h-52 pointer-coarse:min-h-10 pointer-coarse:py-2 pointer-coarse:text-body-lg"
          />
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
