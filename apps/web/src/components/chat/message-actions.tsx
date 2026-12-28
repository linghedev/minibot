/**
 * 重试直接指定原回复和任务，保留输入框的草稿。引用和重新生成由成员确认后作为新消息发送。
 */
import { useOpenReplies } from "#components/canned-replies.tsx";
import { SaveButton } from "#components/save-button.tsx";
import {
  forwardContent,
  messageReference,
  messageText,
  type Message,
  type MessageReference,
} from "@minibot/protocol/api";
import { messageLinks } from "#lib/bookmarks/links.ts";
import { BookmarkFromChat } from "#components/bookmark-dialog.tsx";
import { useContext, useState } from "react";
import { extractTeamSkill } from "./team-skill.logic.ts";
import { BlockerDialog } from "#components/blocker-dialog.tsx";
import { useNavigate } from "react-router";
import { ReminderContext } from "./reminders.tsx";
import { StartChatTaskTodos } from "./todo-drafts.tsx";
import { Link } from "react-router";
import { writeClipboard } from "#components/copy-field.tsx";
import { Icon } from "#components/graphics/icon.tsx";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogDescription,
  DialogFooter,
} from "#components/ui/dialog.tsx";
import { Textarea } from "#components/ui/input.tsx";
import { Button } from "#components/ui/button.tsx";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "#components/ui/dropdown-menu.tsx";
import { messageAnchor, usePaths } from "#lib/paths.ts";
import { useAction } from "#lib/use-action.ts";
import { cn } from "#lib/utils.ts";
import { workspaceStatus } from "#lib/bots/workspace.ts";
import type { ConversationDirectory } from "./conversation.tsx";
import { ForwardDialog } from "./forward-dialog.tsx";
import { ReactionPicker, ReactionCounts } from "./reactions.tsx";
import { useChatState } from "./session.tsx";

/** 顶部保留最近置顶的摘要，列表里的链接沿用消息区的翻页定位。 */
export function PinnedMessages({
  dir,
  chatId,
  botId,
}: {
  dir: ConversationDirectory;
  chatId: string;
  botId?: string;
}) {
  const paths = usePaths();
  const pins = dir.pins;
  const items = pins?.items;
  if (pins?.error)
    return (
      <div
        role="alert"
        className="flex items-center justify-center gap-2 text-label-md text-destructive"
      >
        {pins.error}
        <Button size="sm" variant="ghost" onClick={pins.retry}>
          重试
        </Button>
      </div>
    );
  if (!items?.length) return null;
  return (
    <div className="shrink-0 border-b px-4 py-1">
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <button
            type="button"
            className="mx-auto flex w-full max-w-content items-center gap-3 rounded-md px-2 py-2 text-body-sm hover:bg-accent"
          >
            <span className="shrink-0 font-medium text-brand">置顶 · {items.length}</span>
            <span className="min-w-0 flex-1 truncate text-left">
              {items[0]!.text || "查看原消息"}
            </span>
            <Icon name="chevron-down" className="shrink-0 text-muted-foreground" />
          </button>
        </DropdownMenuTrigger>
        <DropdownMenuContent
          aria-label="置顶消息"
          className="w-(--radix-dropdown-menu-trigger-width)"
        >
          {items.map((item) => (
            <DropdownMenuItem key={item.id} asChild>
              <Link
                to={botId ? paths.botMessage(botId, item.id) : paths.chatMessage(chatId, item.id)}
              >
                <span className="max-w-28 shrink-0 truncate text-muted-foreground">
                  {authorName(item, dir)}
                </span>
                <span className="flex-1 truncate">{item.text || "查看原消息"}</span>
                <Icon name="chevron-right" />
              </Link>
            </DropdownMenuItem>
          ))}
        </DropdownMenuContent>
      </DropdownMenu>
    </div>
  );
}

function authorName({ author }: MessageReference, dir: ConversationDirectory) {
  return author.kind === "member"
    ? (dir.members.get(author.id)?.name ?? "已离开的成员")
    : author.kind === "routine"
      ? author.name
      : (dir.bots.get(author.id)?.name ?? "已删除的 Bot");
}

/** 引用只显示原作者和原文摘要，点击时由消息区负责翻页和定位。 */
export function QuotedMessage({
  reference,
  dir,
  group,
  chatId,
}: {
  reference: MessageReference;
  dir: ConversationDirectory;
  group: boolean;
  chatId: string;
}) {
  const paths = usePaths();
  const name = authorName(reference, dir);
  if (dir.inBranch)
    return (
      <button
        type="button"
        className="max-w-full truncate border-l-2 px-2 text-label-md text-muted-foreground hover:bg-accent"
        onClick={() =>
          document.getElementById(messageAnchor(reference.id))?.scrollIntoView({ block: "center" })
        }
      >
        {name} · {reference.text}
      </button>
    );
  const origin = reference.forward;
  const botId = origin
    ? origin.botId
    : group
      ? null
      : [...dir.bots.values()].find((item) => item.chatId === chatId)?.id;
  return (
    <Link
      to={
        botId
          ? paths.botMessage(botId, reference.id)
          : paths.chatMessage(origin?.chatId ?? chatId, reference.id)
      }
      className="flex max-w-full items-center gap-2 rounded-sm border-l-2 border-muted-foreground px-2 py-1 text-label-md text-muted-foreground hover:bg-accent"
      title="查看原消息"
    >
      {origin && <span className="shrink-0">转发自</span>}
      <span className="max-w-28 shrink-0 truncate font-medium">{name}</span>
      {reference.revision === "edited" && <span className="shrink-0">已编辑</span>}
      <span className="truncate">
        {origin && "· "}
        {reference.text}
      </span>
      <Icon name="chevron-right" className="shrink-0" />
    </Link>
  );
}

/** 临时换模型仅影响本次重试。直接重试仍按 Bot 当前设置派发。 */
export function RetryAction({ message, dir }: { message: Message; dir: ConversationDirectory }) {
  const paths = usePaths();
  const action = useAction((model?: string) =>
    dir.onRetry({ id: message.id, body: { runId: message.run?.id ?? null, model } }),
  );
  const bot = message.author.kind === "bot" && dir.bots.get(message.author.id);
  if (!bot || workspaceStatus(bot) !== "ready") return null;
  const current = bot.model ?? dir.defaultModel;
  const models = dir.providers
    .filter((p) => p.connected)
    .flatMap((p) => p.models.filter((model) => model !== current));
  const unavailable = dir.unavailable.has(bot.id);
  return (
    <>
      <div className="flex shrink-0 items-center">
        {action.pending ? (
          <span role="status" className="text-muted-foreground">
            正在重试…
          </span>
        ) : (
          <>
            {unavailable ? (
              <Link className="font-medium hover:underline" to={paths.botSettings(bot.id, "model")}>
                检查设置
              </Link>
            ) : (
              <button
                type="button"
                className="min-h-7 cursor-pointer font-medium hover:underline"
                onClick={() => void action.run()}
              >
                重试
              </button>
            )}
            {models.length > 0 && (
              <DropdownMenu>
                <DropdownMenuTrigger asChild>
                  <Button variant="ghost" size="icon-sm" aria-label="换模型重试" title="换模型重试">
                    <Icon name="chevron-down" />
                  </Button>
                </DropdownMenuTrigger>
                <DropdownMenuContent align="start">
                  <div className="px-2 py-1.5 text-label-sm text-muted-foreground">换模型重试</div>
                  {models.map((model) => (
                    <DropdownMenuItem key={model} onSelect={() => void action.run(model)}>
                      <span className="max-w-64 truncate" title={model}>
                        {model}
                      </span>
                    </DropdownMenuItem>
                  ))}
                </DropdownMenuContent>
              </DropdownMenu>
            )}
          </>
        )}
      </div>
      {action.error && (
        <span role="alert" className="text-destructive wrap-anywhere">
          {action.error}
        </span>
      )}
    </>
  );
}

/** 触屏和键盘可直接操作。没有关联请求的旧任务只引用这条回复，请成员补足原请求。 */
export function MessageActions({
  message,
  group,
  groupBotIds,
  self,
  dir,
}: {
  message: Message;
  group: boolean;
  groupBotIds?: ReadonlySet<string> | undefined;
  self: boolean;
  dir: ConversationDirectory;
}) {
  const paths = usePaths();
  const navigate = useNavigate();
  const remind = useContext(ReminderContext);
  const { draft } = useChatState(message.chatId);
  const bookmark = useContext(BookmarkFromChat);
  const [blocking, setBlocking] = useState(false);
  const [recorded, setRecorded] = useState(false);
  const replies = useOpenReplies();
  const [mode, setMode] = useState<"edit" | "recall">();
  const [forwarding, setForwarding] = useState(false);
  const pins = dir.pins;
  const pinned = pins?.ids.has(message.id);
  const pin = useAction(() => pins?.set({ messageId: message.id, pinned: !pinned }));
  const startChatTaskTodos = useContext(StartChatTaskTodos);
  const [copy, setCopy] = useState("");
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const author = message.author;
  const bot =
    author.kind === "member"
      ? undefined
      : dir.bots.get(author.kind === "bot" ? author.id : author.botId);
  const notice =
    author.kind === "bot" && !message.run && message.parts.some((p) => p.kind === "notice");
  const failed =
    notice ||
    message.run?.status === "partial" ||
    message.run?.status === "failed" ||
    message.run?.status === "cancelled";
  const text = messageText(message);
  if (
    message.revision === "recalled" ||
    !text ||
    (failed && message.parts.every((p) => p.kind === "notice" || p.kind === "tool")) ||
    message.run?.status === "running" ||
    message.run?.status === "lost"
  )
    return (
      <>
        <ReactionCounts message={message} dir={dir} />
        <ReactionPicker message={message} dir={dir} />
      </>
    );
  const links = open && bookmark ? messageLinks(text) : [];
  const original =
    author.kind === "bot" && message.reference?.revision !== "recalled"
      ? message.reference
      : undefined;
  const ref = text ? messageReference(message) : undefined;
  const canRegenerate =
    bot && author.kind === "bot" && !failed && (!group || groupBotIds?.has(bot.id));
  const prepare = (label: string, value: string, regenerate = false) => {
    const hint =
      regenerate && !original ? "请核对原任务的具体要求。如果信息不足，先问我。确认后，" : "请";
    // 引用原请求时要点名原回复的 Bot。换行隔开指令，避免指令开头恰好能补成别的 Bot 名。
    const mention = group && regenerate && original && canRegenerate ? `@${bot.name}\n` : "";
    if (
      !draft.prepare(
        label,
        mention + hint + value,
        regenerate ? (original ?? ref) : ref,
        regenerate,
      )
    ) {
      setBusy(true);
      setTimeout(() => setBusy(false), 2500);
    }
  };
  const copyText = async () => {
    const ok = await writeClipboard(text).catch(() => false);
    setCopy(ok ? "已复制" : "复制失败，请手动选中");
    setTimeout(() => setCopy(""), 2000);
  };
  return (
    <>
      {blocking && dir.onBlock && (
        <BlockerDialog
          close={() => setBlocking(false)}
          mode={{
            kind: "create",
            members: [...dir.members.values()],
            meId: dir.meId,
            message: { id: message.id, text },
            save: async (body) => {
              await dir.onBlock?.(body);
              setRecorded(true);
            },
          }}
        />
      )}
      {recorded && (
        <Link className="text-label-md text-brand hover:underline" to={paths.blockers}>
          已记为阻塞 · 查看
        </Link>
      )}
      {mode && dir.onRevise && (
        <RevisionDialog
          mode={mode}
          message={message}
          onRevise={dir.onRevise}
          close={() => setMode(undefined)}
        />
      )}
      {forwarding && dir.forwarding && (
        <ForwardDialog
          message={message}
          dir={dir}
          forwarding={dir.forwarding}
          close={() => setForwarding(false)}
        />
      )}
      <ReactionCounts message={message} dir={dir} />
      {pin.error && (
        <span role="alert" className="text-label-sm text-destructive">
          {pin.error}
        </span>
      )}
      {pin.pending && (
        <span role="status" className="text-label-sm text-muted-foreground">
          {pinned ? "正在取消置顶" : "正在置顶"}
        </span>
      )}
      {busy && (
        <span role="status" className="text-label-sm text-attention">
          这条对话正在发送消息，请稍后再试。
        </span>
      )}
      {ref && (
        <div
          role="group"
          aria-label="消息操作"
          data-on-hover={(!open && !copy) || undefined}
          data-floating={(!message.run && !failed) || undefined}
          className={cn(
            "flex items-center rounded-full bg-background text-label-sm text-muted-foreground",
            self ? "left-0" : "right-0",
          )}
        >
          <ReactionPicker message={message} dir={dir} />
          <SaveButton target={{ kind: "message", id: message.id }} />
          <Button
            variant="ghost"
            size="icon-sm"
            aria-label="复制消息"
            title="复制消息"
            onClick={() => void copyText()}
          >
            <Icon name={copy === "已复制" ? "check" : "copy"} />
          </Button>
          {copy && <span role="status">{copy}</span>}
          <DropdownMenu open={open} onOpenChange={setOpen}>
            <DropdownMenuTrigger asChild>
              <Button variant="ghost" size="icon-sm" aria-label="更多消息操作">
                …
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align={self ? "end" : "start"}>
              {links.map((link) => (
                <DropdownMenuItem
                  key={link.url}
                  title={link.url}
                  onSelect={() => bookmark?.({ ...link, messageId: message.id })}
                >
                  <Icon name="link" />
                  <span className="max-w-60 truncate">
                    保存为书签{links.length > 1 && " · " + link.url}
                  </span>
                </DropdownMenuItem>
              ))}
              <DropdownMenuItem asChild>
                <Link
                  to={paths.approvals}
                  state={{ approvalSource: { id: message.id, text: ref.text } }}
                >
                  发起审批
                </Link>
              </DropdownMenuItem>
              <DropdownMenuItem asChild>
                <Link to={paths.decisionDraft(message.id)}>提取决策</Link>
              </DropdownMenuItem>
              <DropdownMenuItem asChild>
                <Link to={paths.bugs} state={{ messageId: message.id, text: text.slice(0, 12000) }}>
                  记为缺陷
                </Link>
              </DropdownMenuItem>
              <DropdownMenuItem asChild>
                <Link to={paths.nudges} state={{ nudgeSource: ref }}>
                  发起催办
                </Link>
              </DropdownMenuItem>
              {replies && (
                <DropdownMenuItem onSelect={() => replies({ message: text })}>
                  保存为常用回复
                </DropdownMenuItem>
              )}
              <DropdownMenuItem onSelect={() => draft.quote(ref)}>引用回复</DropdownMenuItem>
              {self && !message.source && dir.onRevise && (
                <>
                  <DropdownMenuItem onSelect={() => setMode("edit")}>编辑消息</DropdownMenuItem>
                  <DropdownMenuItem onSelect={() => setMode("recall")}>撤回消息</DropdownMenuItem>
                </>
              )}
              {dir.forwarding && messageText(forwardContent(message)) && (
                <DropdownMenuItem onSelect={() => setForwarding(true)}>转发</DropdownMenuItem>
              )}
              {remind && (
                <DropdownMenuItem
                  onSelect={() => remind({ messageId: message.id, preview: text.slice(0, 120) })}
                >
                  稍后提醒
                </DropdownMenuItem>
              )}
              {pins && (
                <DropdownMenuItem
                  disabled={!pins.items || pin.pending || !!pins.error}
                  onSelect={() => void pin.run()}
                >
                  {pinned ? "取消置顶" : "置顶"}
                </DropdownMenuItem>
              )}
              {startChatTaskTodos && (
                <DropdownMenuItem onSelect={() => startChatTaskTodos(message)}>
                  生成待办
                </DropdownMenuItem>
              )}
              <DropdownMenuItem
                onSelect={() => prepare("继续处理", "基于这条消息继续处理，具体要求是：")}
              >
                继续处理
              </DropdownMenuItem>
              {dir.onBlock && (
                <DropdownMenuItem onSelect={() => setBlocking(true)}>记为阻塞</DropdownMenuItem>
              )}
              <DropdownMenuItem
                onSelect={() =>
                  navigate(paths.requests, {
                    state: {
                      requestDraft: {
                        title: text.trim().split("\n")[0]?.slice(0, 80),
                        description: text,
                        source: group ? "群聊" : "Bot 对话",
                        messageId: message.id,
                        priority: "中",
                        proposer:
                          (author.kind === "member"
                            ? dir.members.get(author.id)?.name
                            : author.kind === "routine"
                              ? author.name
                              : bot?.name) ?? "",
                      },
                    },
                  })
                }
              >
                收进需求池
              </DropdownMenuItem>
              {canRegenerate && (
                <DropdownMenuItem
                  onSelect={() =>
                    prepare("重新生成", "重新生成一份回复，不要重复执行已经完成的操作。", true)
                  }
                >
                  重新生成
                </DropdownMenuItem>
              )}
              <DropdownMenuItem
                onSelect={() =>
                  prepare("创建例行任务", "将这条消息里的工作设为例行任务，执行时间是：")
                }
              >
                创建例行任务
              </DropdownMenuItem>
              {message.run?.status === "succeeded" && author.kind === "bot" && (
                <DropdownMenuItem asChild>
                  <Link to={paths.teamSkills} state={{ draft: extractTeamSkill(message) }}>
                    保存为团队技能
                  </Link>
                </DropdownMenuItem>
              )}
              <DropdownMenuItem
                onSelect={() =>
                  prepare("保存为技能", "把这条消息里的做法整理并保存为可复用的技能。")
                }
              >
                保存为技能
              </DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
        </div>
      )}
    </>
  );
}

function RevisionDialog({
  mode,
  message,
  onRevise,
  close,
}: {
  mode: "edit" | "recall";
  message: Message;
  onRevise: NonNullable<ConversationDirectory["onRevise"]>;
  close: () => void;
}) {
  const first = message.parts[0];
  const [text, setText] = useState(first?.kind === "text" ? first.text : "");
  const recall = mode === "recall";
  const action = useAction(async () => {
    await onRevise({
      id: message.id,
      body: recall ? { action: "recall" } : { action: "edit", text },
    });
    close();
  });
  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open && !action.pending) close();
      }}
    >
      <DialogContent showCloseButton={!action.pending}>
        <DialogHeader>
          <DialogTitle>{recall ? "撤回消息？" : "编辑消息"}</DialogTitle>
          <DialogDescription>
            {recall
              ? "消息和引用处将只显示撤回提示。已经派发的任务会继续执行。"
              : "引用摘要会同步更新，已派发的任务不受影响。"}
          </DialogDescription>
        </DialogHeader>
        {!recall && (
          <Textarea
            aria-label="消息正文"
            rows={5}
            value={text}
            disabled={action.pending}
            onChange={(e) => setText(e.target.value)}
          />
        )}
        {action.error && (
          <p role="alert" className="text-body-sm text-destructive">
            {action.error}
          </p>
        )}
        <DialogFooter>
          <Button variant="ghost" disabled={action.pending} onClick={close}>
            取消
          </Button>
          <Button
            variant={recall ? "destructive-soft" : "default"}
            disabled={action.pending}
            onClick={() => void action.run()}
          >
            {action.pending ? "处理中…" : recall ? "确认撤回" : "保存"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
