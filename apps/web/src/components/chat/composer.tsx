/**
 * 对话底部的输入框（DESIGN.md「输入框」「输入框里的附件」两条）：胶囊形，回车发送、Shift + 回车换行，输入 `@` 弹出 Bot 列表；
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
  type KeyboardEvent,
  useEffect,
  useEffectEvent,
  useId,
  useSyncExternalStore,
  useRef,
  useState,
} from "react";
import { createPortal } from "react-dom";
import { AttachmentChip, DropOverlay } from "./attachments.tsx";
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
import { createDraft, type Draft } from "#lib/chats/draft.ts";
import { activeMention, applyMention } from "./composer.logic.ts";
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
  onSend,
  upload,
  initial = [],
}: {
  placeholder: string;
  candidates?: readonly MentionCandidate[];
  draft?: Draft;
  onSend: (text: string, attachments: string[]) => Promise<unknown> | void;
  upload: Uploader;
  initial?: readonly PendingAttachment[];
}) {
  const [draft] = useState(() => shared ?? createDraft(initial));
  useEffect(() => (shared ? undefined : draft.dispose), [draft, shared]);
  const { value, attached, notices, pending, error } = useSyncExternalStore(
    draft.subscribe,
    draft.snapshot,
  );
  const [dropZone, setDropZone] = useState<HTMLElement | null>(null);
  const [dragging, setDragging] = useState(false);
  const picker = useRef<HTMLInputElement>(null);
  const [caret, setCaret] = useState(0);
  const [highlight, setHighlight] = useState(0);
  // 按 Esc 关掉的是哪一个 @（它的位置），同一个 @ 不再自动弹出。
  const [dismissedAt, setDismissedAt] = useState(-1);
  const area = useRef<HTMLTextAreaElement>(null);
  const listId = useId();

  const mention = candidates.length ? activeMention(value, caret) : undefined;
  const matches = mention
    ? candidates
        .filter((c) => c.name.toLowerCase().includes(mention.query.toLowerCase()))
        .slice(0, 8)
    : [];
  const open = Boolean(mention && matches.length && dismissedAt !== mention.start);
  const current = Math.min(highlight, matches.length - 1);

  const pick = (name: string) => {
    if (!mention) return;
    const next = applyMention(value, caret, mention, name);
    draft.change(next.value);
    setCaret(next.caret);
    // 受控的 textarea 要等 React 写入新值后再移动光标。
    requestAnimationFrame(() => area.current?.setSelectionRange(next.caret, next.caret));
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

  const text = value.trim();
  const ready = canSend(text, attached);
  // 写了字才说明哪里不行（如超过 20000 个字符）；什么都没写时不报「请填写消息」，只是不能发送。
  const problem = text ? messageProblem(text, attached) : undefined;
  const send = () => draft.send(onSend);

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
    if (e.nativeEvent.isComposing) return;
    if (open && (e.key === "ArrowDown" || e.key === "ArrowUp")) {
      e.preventDefault();
      const step = e.key === "ArrowDown" ? 1 : -1;
      setHighlight((current + step + matches.length) % matches.length);
    } else if (open && (e.key === "Enter" || e.key === "Tab")) {
      e.preventDefault();
      pick(matches[current]!.name);
    } else if (open && e.key === "Escape") {
      e.preventDefault();
      setDismissedAt(mention!.start);
    } else if (e.key === "Enter" && !e.shiftKey) {
      e.preventDefault();
      void send();
    }
  };

  return (
    <div className="relative">
      {error && !open && (
        <p role="alert" className="px-5 pb-2 text-label-sm text-destructive">
          没发出去：{error}
        </p>
      )}
      {open && (
        <ul
          id={listId}
          role="listbox"
          aria-label="可以 @ 的 Bot"
          className="absolute bottom-full left-0 mb-2 w-72 rounded-lg border bg-popover p-1 shadow-popover"
        >
          {matches.map((c, i) => (
            <li
              key={c.name}
              id={`${listId}-${i}`}
              role="option"
              aria-selected={i === current}
              // 用 mousedown 而不是 click：click 之前输入框会先失去焦点。
              onMouseDown={(e) => {
                e.preventDefault();
                pick(c.name);
              }}
              onMouseEnter={() => setHighlight(i)}
              className={cn(
                "flex h-11 cursor-pointer items-center gap-2.5 rounded-sm px-2",
                i === current && "bg-accent",
              )}
            >
              <BotAvatar id={c.botId} size={24} mood={c.online ? "idle" : "offline"} />
              <span className="min-w-0 flex-1 truncate text-label-lg">{c.name}</span>
              <span className="text-label-sm text-muted-foreground">
                {c.online ? c.detail : `${c.detail} · 离线`}
              </span>
            </li>
          ))}
        </ul>
      )}
      <div className="flex flex-col gap-1.5 rounded-3xl border bg-card px-2 py-1.75 focus-within:border-ring focus-within:ring-1 focus-within:ring-ring">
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
        <div className="flex items-end gap-1">
          <Button
            size="icon"
            variant="ghost"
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
            role={candidates.length ? "combobox" : undefined}
            aria-autocomplete={candidates.length ? "list" : undefined}
            aria-expanded={candidates.length ? open : undefined}
            aria-controls={open ? listId : undefined}
            aria-activedescendant={open ? `${listId}-${current}` : undefined}
            onChange={(e) => {
              draft.change(e.target.value);
              setCaret(e.target.selectionStart);
              setHighlight(0);
            }}
            onSelect={(e) => setCaret(e.currentTarget.selectionStart)}
            onKeyDown={onKeyDown}
            onPaste={onPaste}
            className="field-sizing-content max-h-48 min-h-9 min-w-0 flex-1 resize-none bg-transparent px-1 py-1.5 text-body-lg outline-none placeholder:text-faint-foreground"
          />
          <Button
            size="icon"
            aria-label="发送"
            disabled={!ready || pending}
            onClick={() => void send()}
          >
            <Icon name="send" />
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
