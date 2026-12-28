/**
 * 重试直接指定原回复和任务，保留输入框的草稿。引用和重新生成由成员确认后作为新消息发送。
 */
import {
  editMessageBodySchema,
  messageReference,
  messageText,
  type Message,
  type MessageReference,
} from "@minibot/protocol/api";
import { useState } from "react";
import { Link } from "react-router";
import { writeClipboard } from "#components/copy-field.tsx";
import { Icon } from "#components/graphics/icon.tsx";
import { Button } from "#components/ui/button.tsx";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "#components/ui/dropdown-menu.tsx";
import {
  Dialog,
  DialogContent,
  DialogTitle,
  DialogDescription,
  DialogFooter,
} from "#components/ui/dialog.tsx";
import { schemaProblem } from "#lib/form.ts";
import { usePaths } from "#lib/paths.ts";
import { useAction } from "#lib/use-action.ts";
import { cn } from "#lib/utils.ts";
import { workspaceStatus } from "#lib/bots/workspace.ts";
import type { ConversationDirectory } from "./conversation.tsx";
import { useChatState } from "./session.tsx";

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
  const author = reference.author;
  const name =
    author.kind === "member"
      ? (dir.members.get(author.id)?.name ?? "已离开的成员")
      : author.kind === "routine"
        ? author.name
        : (dir.bots.get(author.id)?.name ?? "已删除的 Bot");
  const bot = !group && [...dir.bots.values()].find((item) => item.chatId === chatId);
  return (
    <Link
      to={bot ? paths.botMessage(bot.id, reference.id) : paths.chatMessage(chatId, reference.id)}
      className="flex max-w-full items-center gap-2 rounded-sm border-l-2 border-muted-foreground px-2 py-1 text-label-md text-muted-foreground hover:bg-accent"
      title="查看原消息"
    >
      <span className="max-w-28 shrink-0 truncate font-medium">{name}</span>
      <span className="truncate">{reference.text}</span>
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
  const { draft } = useChatState(message.chatId);
  const [mode, setMode] = useState<"edit" | "recall">();
  const revise = self && !message.source ? dir.onRevise : undefined;
  const first = message.parts[0];
  const originalText = first?.kind === "text" && message.parts.length === 1 ? first.text : "";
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
    !text ||
    (failed && message.parts.every((p) => p.kind === "notice" || p.kind === "tool")) ||
    message.run?.status === "running" ||
    message.run?.status === "lost"
  )
    return null;
  const original = author.kind === "bot" ? message.reference : undefined;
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
      {mode && revise && (
        <RevisionDialog
          mode={mode}
          original={originalText}
          close={() => setMode(undefined)}
          save={(value) => revise({ id: message.id, ...value })}
        />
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
          <Button variant="ghost" size="sm" onClick={() => draft.quote(ref)}>
            引用回复
          </Button>
          <DropdownMenu open={open} onOpenChange={setOpen}>
            <DropdownMenuTrigger asChild>
              <Button variant="ghost" size="icon-sm" aria-label="更多消息操作">
                …
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align={self ? "end" : "start"}>
              {revise && originalText && (
                <DropdownMenuItem onSelect={() => setMode("edit")}>编辑消息</DropdownMenuItem>
              )}
              <DropdownMenuItem
                onSelect={() => prepare("继续处理", "基于这条消息继续处理，具体要求是：")}
              >
                继续处理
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
              <DropdownMenuItem
                onSelect={() =>
                  prepare("保存为技能", "把这条消息里的做法整理并保存为可复用的技能。")
                }
              >
                保存为技能
              </DropdownMenuItem>
              {revise && (
                <DropdownMenuItem variant="destructive" onSelect={() => setMode("recall")}>
                  撤回消息
                </DropdownMenuItem>
              )}
            </DropdownMenuContent>
          </DropdownMenu>
        </div>
      )}
    </>
  );
}

function RevisionDialog({
  mode,
  original,
  close,
  save,
}: {
  mode: "edit" | "recall";
  original: string;
  close: () => void;
  save: (value: { text?: string }) => Promise<unknown>;
}) {
  const [text, setText] = useState(original);
  const edit = mode === "edit";
  const action = useAction(() => save(edit ? { text } : {}));
  const problem = edit ? schemaProblem(editMessageBodySchema, { text }) : undefined;
  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open && !action.pending) close();
      }}
    >
      <DialogContent showCloseButton={false}>
        <DialogTitle>{edit ? "编辑消息" : "撤回这条消息？"}</DialogTitle>
        <DialogDescription>
          {edit
            ? "保存后，所有成员都会看到修改，Bot 不会重新执行任务。"
            : "撤回后，原处只显示「已撤回」。已经开始的任务会继续执行。"}
        </DialogDescription>
        {edit && (
          <textarea
            aria-label="消息正文"
            className="min-h-32 w-full resize-y rounded-md border bg-background p-3 text-body-md"
            value={text}
            disabled={action.pending}
            onChange={(e) => {
              setText(e.target.value);
              action.reset();
            }}
          />
        )}
        {(problem || action.error) && (
          <p role="alert" className="text-body-sm text-destructive">
            {problem ?? action.error}
          </p>
        )}
        <DialogFooter>
          <Button variant="ghost" disabled={action.pending} onClick={close}>
            取消
          </Button>
          <Button
            variant={edit ? "default" : "destructive-soft"}
            disabled={action.pending || !!problem || (edit && text.trim() === original)}
            onClick={async () => {
              if (await action.run()) close();
            }}
          >
            {edit ? (action.pending ? "保存中…" : "保存") : action.pending ? "撤回中…" : "撤回"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
