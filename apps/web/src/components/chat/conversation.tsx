/**
 * 把一串消息排成对话（DESIGN.md「气泡」「居中的事件行」两条）。
 *
 * - 同一作者、相隔不到 5 分钟的消息排成一组，只在组的开头写一次名字；例行任务的一次触发总是另起一组。
 * - 相隔超过 15 分钟时插一行居中的时间；同一次例行任务触发的消息之间不插。
 * - 例行任务触发的消息前插一行「xx 的例行任务「名称」」，指令算作这个 Bot 说的话。
 * - 当前成员自己的话靠右、墨色；其他人和 Bot 靠左、灰色。Bot 自己的对话里，Bot 的话不带头像和名字。
 *
 * 流式输出时每帧都会重新渲染整个对话，所以每条消息的内容用 `memo` 包住：缓存里没变的消息还是原来的对象，
 * 只有正在输出的那条重新解析 Markdown。调用方给的 `onStop`、`onFillSecret` 要是稳定的函数，否则 `memo` 不起作用。
 */
import { memo, type ReactNode, useMemo } from "react";
import { BotAvatar, MemberAvatar } from "#components/graphics/bot-avatar.tsx";
import { MessageAttachments } from "./attachments.tsx";
import { renderPart } from "./part-kinds.tsx";
import { EventLine, RunLine } from "./parts.tsx";
import type { SecretFill } from "./secret-card.tsx";
import { WorkLog } from "./work-log.tsx";
import { formatTime } from "#lib/text/format.ts";
import { messageAnchor } from "#lib/paths.ts";
import type { Author, Bot, Member, Message, PiCatalog, Skill } from "@minibot/protocol/api";
import { cn } from "#lib/utils.ts";
import { zh } from "#lib/text/spacing.ts";
import { segmentParts } from "#lib/chats/work-log.ts";

/** 排对话时要查的名字。 */
export type ConversationDirectory = {
  meId: string;
  /** / 选择器只需要成员技能清单和在线机器公布的资源，不读技能正文。 */
  skills?: readonly Skill[] | undefined;
  pi?: ReadonlyMap<string, PiCatalog>;
  bots: ReadonlyMap<string, Bot>;
  members: ReadonlyMap<string, Member>;
  /** 所在机器离线的 Bot，它们的头像显示成离线的样子。 */
  offline: ReadonlySet<string>;
  /** 现有连接的 id。不再需要的凭证卡片据此说明是连接被删了、还是只是不再引用这条凭证；还没取到时不给。 */
  connections?: ReadonlySet<string> | undefined;
};

type Item =
  | { kind: "event"; key: string; icon?: "clock"; text: string }
  | { kind: "group"; key: string; author: Author; messages: Message[] };

const MINUTE = 60_000;
const authorKey = (a: Author) =>
  a.kind === "member" ? `member:${a.id}` : `bot:${a.kind === "bot" ? a.id : a.botId}`;

function arrange(messages: readonly Message[], dir: ConversationDirectory, now: number) {
  const items: Item[] = [];
  let prev: Message | undefined;
  for (const m of messages) {
    if (m.author.kind === "routine") {
      const bot = dir.bots.get(m.author.botId);
      const via =
        m.author.via === "webhook"
          ? "（webhook）"
          : m.author.via === "manual"
            ? "（立即触发）"
            : "";
      items.push({
        kind: "event",
        key: `e-${m.id}`,
        icon: "clock",
        text: zh`${bot?.name ?? "已删除的 Bot"}的例行任务「${m.author.name}」${via} · ${formatTime(m.createdAt, now)}`,
      });
    } else if (
      !prev ||
      (m.createdAt - prev.createdAt > 15 * MINUTE && !(m.fireId && m.fireId === prev.fireId))
    ) {
      items.push({ kind: "event", key: `e-${m.id}`, text: formatTime(m.createdAt, now) });
    }
    const last = items.at(-1);
    if (
      last?.kind === "group" &&
      authorKey(last.author) === authorKey(m.author) &&
      prev &&
      prev.fireId === m.fireId &&
      m.createdAt - prev.createdAt < 5 * MINUTE
    )
      last.messages.push(m);
    else items.push({ kind: "group", key: m.id, author: m.author, messages: [m] });
    prev = m;
  }
  return items;
}

const MessageBody = memo(function MessageBody({
  message,
  self,
  mentions,
  dir,
  onStop,
  onFillSecret,
}: {
  message: Message;
  self: boolean;
  mentions: ReadonlySet<string>;
  dir: ConversationDirectory;
  onStop: (runId: string) => Promise<unknown> | void;
  onFillSecret: (secret: SecretFill) => Promise<unknown> | void;
}) {
  const out: ReactNode[] = [];
  // 附件在文字气泡上面；只发了附件时那段文字是空的，不画气泡。
  if (message.attachments?.length)
    out.push(<MessageAttachments key="attachments" files={message.attachments} self={self} />);
  const run = message.run;
  // server 追加在末尾的失败原因由任务行展开，离线等没有任务的提示照常显示。
  const parts =
    run?.status === "failed" && message.parts.at(-1)?.kind === "notice"
      ? message.parts.slice(0, -1)
      : message.attachments?.length
        ? message.parts.filter((part) => part.kind !== "text" || part.text !== "")
        : message.parts;
  // 连续的工具调用合成一段工作记录，其余段落各自画。
  for (const seg of segmentParts(parts, message.parts)) {
    if (seg.kind === "work")
      out.push(<WorkLog key={seg.key} messageId={message.id} steps={seg.steps} />);
    else
      out.push(
        renderPart(seg.part, seg.index, {
          self,
          mentions,
          dir,
          parts: message.parts,
          onFillSecret,
        }),
      );
  }
  if (run && message.author.kind === "bot") {
    const botId = message.author.id;
    out.push(
      <RunLine
        key="run"
        botId={botId}
        run={run}
        parts={message.parts}
        onStop={() => onStop(run.id)}
      />,
    );
  }
  return (
    <div
      id={messageAnchor(message.id)}
      data-message
      className={cn("flex w-full min-w-0 flex-col gap-1.5", self ? "items-end" : "items-start")}
    >
      {out}
    </div>
  );
});

/** 当前成员自己最近一条消息的 id，给 `ChatPane` 的 `ownId`。 */
export function lastOwnId(messages: readonly Message[], meId: string): string | undefined {
  return messages.findLast((m) => m.author.kind === "member" && m.author.id === meId)?.id;
}

/**
 * 对话的消息列表。`variant` 为 `bot` 时是某个 Bot 自己的对话，为 `group` 时是群聊。
 * @param onStop 点了「停止」，参数是任务 id；任何成员都可以点（PRD C-5）。返回 Promise 时，等待期间按钮不可点，失败的原因写在旁边
 * @param onFillSecret 在凭证卡片里填了值、点了「保存」；任何成员都可以填。返回 Promise 时，失败的原因写在卡片里
 */
export function Conversation({
  messages,
  variant,
  dir,
  now,
  onStop,
  onFillSecret,
}: {
  messages: readonly Message[];
  variant: "bot" | "group";
  dir: ConversationDirectory;
  now: number;
  onStop: (runId: string) => Promise<unknown> | void;
  onFillSecret: (secret: SecretFill) => Promise<unknown> | void;
}) {
  const mentions = useMemo(
    () =>
      new Set([
        ...[...dir.bots.values()].map((b) => b.name),
        ...[...dir.members.values()].map((m) => m.name),
      ]),
    [dir.bots, dir.members],
  );
  return (
    <div role="log" aria-label="消息" className="flex flex-col gap-5">
      {arrange(messages, dir, now).map((item) => {
        if (item.kind === "event")
          return (
            <EventLine key={item.key} icon={item.icon}>
              {item.text}
            </EventLine>
          );
        const a = item.author;
        const self = a.kind === "member" && a.id === dir.meId;
        const body = item.messages.map((m) => (
          <MessageBody
            key={m.id}
            message={m}
            self={self}
            mentions={mentions}
            dir={dir}
            onStop={onStop}
            onFillSecret={onFillSecret}
          />
        ));
        if (self)
          return (
            <div key={item.key} className="flex flex-col items-end gap-1.5">
              {body}
            </div>
          );
        const botId = a.kind === "member" ? undefined : a.kind === "bot" ? a.id : a.botId;
        const member = a.kind === "member" ? dir.members.get(a.id) : undefined;
        if (variant === "bot" && botId)
          return (
            <div key={item.key} className="flex flex-col items-start gap-1.5">
              {body}
            </div>
          );
        return (
          <div key={item.key} className="grid grid-cols-[28px_minmax(0,1fr)] gap-x-2">
            {botId ? (
              <BotAvatar id={botId} size={28} mood={dir.offline.has(botId) ? "offline" : "idle"} />
            ) : (
              <MemberAvatar name={member?.name ?? "?"} />
            )}
            <div className="flex min-w-0 flex-col items-start gap-1.5">
              <div className="flex h-7 items-center gap-2 px-1 text-label-sm text-muted-foreground">
                {botId
                  ? (dir.bots.get(botId)?.name ?? "已删除的 Bot")
                  : (member?.name ?? "已离开的成员")}
                {member && <span>{formatTime(item.messages[0]!.createdAt, now)}</span>}
              </div>
              {body}
            </div>
          </div>
        );
      })}
    </div>
  );
}
