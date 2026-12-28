/**
 * 对话里显示 Bot 的分派和子回复的来处。只有 server 确认的分派才带承接方头像和回复链接。
 * 分派行自己读取对话传入的消息索引，关联任务有新状态时无需重新解析正文。
 */
import type { Message } from "@minibot/protocol/api";
import { createContext, type ReactNode, useContext } from "react";
import { Link } from "react-router";
import { BotAvatar } from "#components/graphics/bot-avatar.tsx";
import { Icon } from "#components/graphics/icon.tsx";
import { WorkingDots } from "#components/status.tsx";
import { RUN_STATUS_TEXT } from "#lib/chats/run-result.ts";
import { delegationOfReply, delegationResult, type ToolPart } from "#lib/chats/work-log.ts";
import { usePaths } from "#lib/paths.ts";
import { zh } from "#lib/text/spacing.ts";
import { cn } from "#lib/utils.ts";
import type { ConversationDirectory } from "./conversation.tsx";
import { QuotedMessage } from "./message-actions.tsx";

const Messages = createContext<ReadonlyMap<string, Message>>(new Map());

/** 只索引当前对话已加载的消息。定位到尚未加载的消息时仍由 ChatPane 翻页。 */
export const DelegationMessages = Messages.Provider;

const STATUS = {
  unconfirmed: ["未确认", "text-muted-foreground"],
  assigned: ["已分派", "text-muted-foreground"],
  rejected: ["分派失败", "text-destructive"],
  resultMissing: ["未收到结果", "text-destructive"],
  running: [RUN_STATUS_TEXT.running, "text-brand"],
  succeeded: ["已回复", "text-success"],
  failed: [RUN_STATUS_TEXT.failed, "text-destructive"],
  cancelled: [RUN_STATUS_TEXT.cancelled, "text-muted-foreground"],
  lost: [RUN_STATUS_TEXT.lost, "text-attention"],
  partial: [RUN_STATUS_TEXT.partial, "text-attention"],
  waiting: [RUN_STATUS_TEXT.waiting, "text-attention"],
} satisfies Record<ReturnType<typeof delegationResult>["kind"], [string, string]>;

type Location = {
  message: Message;
  group: boolean;
  bots: ConversationDirectory["bots"];
};

function DelegationLine({
  message,
  group,
  bots,
  messageId,
  title,
  botId,
  children,
}: Location & {
  messageId?: string | undefined;
  title?: string;
  botId?: string | undefined;
  children: ReactNode;
}) {
  const paths = usePaths();
  const body = (
    <>
      {botId && <BotAvatar id={botId} size={20} className="self-start" />}
      <span className="flex min-w-0 flex-1 flex-col gap-0.5">{children}</span>
      {messageId && <Icon name="chevron-right" className="shrink-0" />}
    </>
  );
  const className =
    "flex min-h-8 max-w-full items-center gap-2 rounded-sm border-l-2 border-border px-2 py-1 text-label-md text-muted-foreground";
  if (!messageId) return <div className={className}>{body}</div>;
  const bot = !group && [...bots.values()].find((item) => item.chatId === message.chatId);
  return (
    <Link
      to={bot ? paths.botMessage(bot.id, messageId) : paths.chatMessage(message.chatId, messageId)}
      className={cn(className, "hover:bg-accent")}
      title={title}
    >
      {body}
    </Link>
  );
}

/** 父回复正文里的分派。请求未确认时，目标只是 Bot 提供的文字。 */
export function DelegationPart({ part, ...location }: Location & { part: ToolPart }) {
  const messages = useContext(Messages);
  const confirmed = part.delegation;
  if (part.tool === "message_bot") {
    const name = confirmed
      ? (location.bots.get(confirmed.botId)?.name ?? confirmed.name)
      : part.target;
    return (
      <DelegationLine
        {...location}
        botId={confirmed?.botId}
        messageId={confirmed?.messageId}
        title="查看群聊里的请求"
      >
        <span className="truncate">
          {confirmed
            ? zh`已联系${name}`
            : part.state === "error"
              ? "未能发出请求"
              : zh`正在联系${name}`}
        </span>
        {!confirmed && part.state === "error" && part.output && (
          <span className="wrap-anywhere">{part.output}</span>
        )}
      </DelegationLine>
    );
  }
  const reply = confirmed && messages.get(confirmed.messageId);
  const { kind, replyId } = delegationResult(part, location.message, reply);
  const [label, color] = STATUS[kind];
  const name = confirmed
    ? (location.bots.get(confirmed.botId)?.name ?? confirmed.name)
    : part.target.trim();
  return (
    <DelegationLine
      {...location}
      botId={confirmed?.botId}
      messageId={replyId}
      title={zh`查看${name}的回复`}
    >
      <span className="flex min-w-0 flex-wrap items-center gap-x-2">
        <span className="font-medium text-foreground wrap-anywhere">
          {name ? (confirmed ? zh`分派给${name}` : zh`申请分派给${name}`) : "申请分派"}
        </span>
        <span className={cn("inline-flex shrink-0 items-center gap-1.5 text-label-sm", color)}>
          {kind === "running" ? (
            <WorkingDots />
          ) : (
            <span aria-hidden="true" className="size-1.5 rounded-full bg-current" />
          )}
          {label}
        </span>
      </span>
      {confirmed && (
        <span className={cn("whitespace-pre-wrap wrap-anywhere", replyId && "line-clamp-2")}>
          {confirmed.task}
        </span>
      )}
      {(kind === "rejected" || (kind === "resultMissing" && part.state === "error")) &&
        part.output && <span className="whitespace-pre-wrap wrap-anywhere">{part.output}</span>}
    </DelegationLine>
  );
}

/** 读到来源前沿用普通引用定位，等工具记录与引用互相吻合后再说明分派。 */
export function DelegationReference({
  message,
  group,
  dir,
}: Pick<Location, "message" | "group"> & { dir: ConversationDirectory }) {
  const messages = useContext(Messages);
  const reference = message.reference;
  if (reference?.author.kind !== "bot") return null;
  const source = messages.get(reference.id);
  if (!source)
    return <QuotedMessage reference={reference} dir={dir} group={group} chatId={message.chatId} />;
  const delegation = delegationOfReply(message, source);
  if (!delegation)
    return group ? (
      <QuotedMessage reference={reference} dir={dir} group={group} chatId={message.chatId} />
    ) : null;
  const botId = reference.author.id;
  const name = dir.bots.get(botId)?.name ?? "已删除的 Bot";
  return (
    <DelegationLine
      message={message}
      group={group}
      bots={dir.bots}
      botId={botId}
      messageId={reference.id}
      title="查看分派消息"
    >
      <span className="font-medium text-foreground wrap-anywhere">{zh`${name}分派的任务`}</span>
      <span className="whitespace-pre-wrap wrap-anywhere">{delegation.task}</span>
    </DelegationLine>
  );
}
