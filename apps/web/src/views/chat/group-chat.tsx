/** 群聊页共用界面。顶栏用群聊设置列出成员，并从当前对话的任务状态显示活动。 */
import { type ReactNode, useMemo, useState } from "react";
import {
  GroupChatSettingsDialog,
  type GroupChatBots,
} from "#components/bots/group-chat-settings.tsx";
import { BotAvatar } from "#components/graphics/bot-avatar.tsx";
import { Icon } from "#components/graphics/icon.tsx";
import { Button } from "#components/ui/button.tsx";
import { FieldHint } from "#components/ui/input.tsx";
import { WorkingDots } from "#components/status.tsx";
import { PinnedMessages } from "#components/chat/message-actions.tsx";
import { ChatResources } from "#components/chat/chat-resources.tsx";
import { ChatPane, type OlderMessages, type UnreadPosition } from "#components/chat/chat-pane.tsx";
import { Composer, type MentionCandidate } from "#components/chat/composer.tsx";
import type { SecretFill } from "#components/chat/secret-card.tsx";
import {
  Conversation,
  type ConversationDirectory,
  lastOwnId,
} from "#components/chat/conversation.tsx";
import { findMentions, type Chat, type Message, type UpdateChatBody } from "@minibot/protocol/api";
import type { Send } from "#lib/chats/draft.ts";
import type { Uploader } from "#lib/chats/attachments.ts";
import { useChatState } from "#components/chat/session.tsx";
import { PollDialog, type PollPanel } from "./poll-dialog.tsx";
import { zh } from "#lib/text/spacing.ts";
import { type ChatMenu, ChatTitleMenu } from "./chat-menu.tsx";

type GroupChat = Extract<Chat, { kind: "group" }>;
type SaveGroupChat = (body: UpdateChatBody) => Promise<unknown> | void;

function GroupChatHeader({
  resources,
  chat,
  bots,
  search,
  members,
  lead,
  active,
  polls,
  menu,
  exportAction,
  onSave,
}: {
  resources: ReactNode;
  chat: GroupChat;
  bots: GroupChatBots;
  search?: ReactNode;
  members: readonly MentionCandidate[];
  lead: MentionCandidate | undefined;
  active: ReadonlySet<string>;
  polls: PollPanel | undefined;
  exportAction: ReactNode;
  menu: ChatMenu | undefined;
  onSave: SaveGroupChat;
}) {
  const [managing, setManaging] = useState(false);
  const priority = (id: string) => Number(id === lead?.botId) * 2 + Number(active.has(id));
  const avatars = members.toSorted((a, b) => priority(b.botId) - priority(a.botId)).slice(0, 3);
  return (
    <header className="relative flex min-h-14 shrink-0 items-center gap-2.5 border-b px-3 py-1.5 sm:px-4 md:px-5">
      <span
        aria-hidden="true"
        className="inline-flex size-8 shrink-0 items-center justify-center rounded-md bg-muted text-title text-muted-foreground"
      >
        #
      </span>
      <div className="flex min-w-0 flex-1 flex-col">
        <ChatTitleMenu name={chat.name} menu={menu} />
        <div className="flex min-w-0 items-center gap-2 text-label-sm text-muted-foreground">
          {lead && (
            <span className="min-w-0 truncate" title={lead.name}>
              负责人 · {lead.name}
            </span>
          )}
          <span role="status" className="inline-flex shrink-0 items-center gap-1.5">
            {active.size > 0 && (
              <>
                <WorkingDots className="text-brand" /> {active.size} 位正在处理
              </>
            )}
          </span>
        </div>
      </div>
      {polls && <PollDialog panel={polls} />}
      {exportAction}
      {resources}
      {search}
      <GroupChatSettingsDialog
        open={managing}
        onOpenChange={setManaging}
        bots={bots}
        mode={{ kind: "edit", chat, onSave }}
        trigger={
          <Button
            variant="outline"
            aria-label="管理群聊"
            aria-description={"data" in bots ? `${members.length} 位 Bot` : undefined}
            title="管理群聊"
            className="gap-1.5 px-2.5"
          >
            {avatars.length > 0 ? (
              <span className="flex -space-x-1">
                {avatars.map((bot) => (
                  <BotAvatar
                    key={bot.botId}
                    id={bot.botId}
                    size={24}
                    mood={!bot.online ? "offline" : active.has(bot.botId) ? "working" : "idle"}
                  />
                ))}
              </span>
            ) : (
              <Icon name="settings" />
            )}
            {"data" in bots && (
              <span className="tabular-nums">
                {members.length}
                <span className="hidden lg:inline"> 位 Bot</span>
              </span>
            )}
          </Button>
        }
      />
    </header>
  );
}

function EmptyGroupChat({
  members,
  onMention,
}: {
  members: readonly MentionCandidate[];
  onMention: (bot?: MentionCandidate) => void;
}) {
  return (
    <div className="flex flex-col items-center gap-4 px-2 py-12 text-center">
      <h2 className="text-title">还没有消息</h2>
      {members.length > 0 && (
        <div
          className="flex max-w-lg flex-wrap justify-center gap-2"
          role="group"
          aria-label="快速指定 Bot"
        >
          {members.slice(0, 6).map((bot) => (
            <Button
              key={bot.botId}
              variant="outline"
              className="max-w-full gap-2 pr-3 pl-2"
              aria-label={zh`指定${bot.name}`}
              title={bot.name}
              onClick={() => onMention(bot)}
            >
              <BotAvatar id={bot.botId} size={24} mood={bot.online ? "idle" : "offline"} />
              <span className="truncate">{bot.name}</span>
            </Button>
          ))}
          {members.length > 6 && (
            <Button variant="ghost" onClick={() => onMention()}>
              更多 Bot
            </Button>
          )}
        </div>
      )}
    </div>
  );
}

/**
 * @param props.messages 已经取到的消息，按时间从早到晚。`messageStatus` 有值时在顶栏下显示加载或重试界面。
 * @param props.candidates 团队的 Bot 目录，在交给群聊输入框之前按成员范围过滤。
 * @param props.onSave 保存群聊设置，失败时在弹窗中显示原因。
 * @param props.onSend 发一条消息，失败时保留草稿并显示原因。
 * @param props.onFillSecret 保存凭证，传入稳定的函数以复用已经渲染的消息。
 */
export function GroupChatView({
  chat,
  bots,
  messages,
  search,
  messageStatus,
  older,
  unread,
  dir,
  now,
  candidates,
  onSend,
  onSave,
  onFillSecret,
  upload,
  polls,
  menu,
  exportAction,
}: {
  chat: GroupChat;
  bots: GroupChatBots;
  messages: readonly Message[];
  search?: ReactNode;
  messageStatus?: ReactNode;
  older?: OlderMessages;
  unread?: UnreadPosition;
  dir: ConversationDirectory;
  now: number;
  candidates: readonly MentionCandidate[];
  onSend: Send;
  onSave: SaveGroupChat;
  onFillSecret: (secret: SecretFill) => Promise<unknown> | void;
  upload: Uploader;
  polls?: PollPanel;
  exportAction: ReactNode;
  menu?: ChatMenu;
}) {
  const state = useChatState(chat.id);
  const members = useMemo(() => {
    if (chat.memberBotIds === undefined) return candidates;
    const explicit = new Set(chat.memberBotIds);
    return candidates.filter((bot) => explicit.has(bot.botId));
  }, [candidates, chat.memberBotIds]);
  const memberIds = useMemo(() => new Set(members.map((bot) => bot.botId)), [members]);
  const lead = members.find((bot) => bot.botId === chat.leadBotId);
  const active = new Set<string>();
  const running = new Set<string>();
  for (const message of messages) {
    if (message.author.kind !== "bot" || message.run?.status !== "running") continue;
    active.add(message.author.id);
    if (!message.fireId) running.add(message.author.id);
  }

  function mention(bot?: MentionCandidate) {
    const { value } = state.draft.snapshot();
    if (!bot || !findMentions(value, [...dir.bots.values()]).includes(bot.botId)) {
      const prefix = /(^|\s)@$/.test(value)
        ? value.slice(0, -1)
        : value + (/\S$/.test(value) ? " " : "");
      state.draft.change(`${prefix}@${bot ? `${bot.name} ` : ""}`);
    }
    state.draft.requestFocus();
  }

  return (
    <div className="flex h-full flex-col">
      <GroupChatHeader
        exportAction={exportAction}
        resources={
          !messageStatus && (
            <ChatResources
              key={chat.id}
              chatId={chat.id}
              messages={messages}
              dir={dir}
              history={older?.history}
            />
          )
        }
        search={search}
        chat={chat}
        bots={bots}
        members={members}
        lead={lead}
        active={active}
        polls={polls}
        menu={menu}
        onSave={onSave}
      />
      {messageStatus ?? (
        <ChatPane
          header={<PinnedMessages dir={dir} chatId={chat.id} />}
          state={state}
          older={older}
          unread={unread}
          firstId={messages[0]?.id}
          ownId={lastOwnId(messages, dir.meId)}
          footer={
            "data" in bots ? (
              <Composer
                messages={messages}
                placeholder={
                  members.length
                    ? "发消息，输入 @ 指定 Bot"
                    : chat.memberBotIds?.length === 0
                      ? "群内暂无 Bot，点群名添加"
                      : "发消息"
                }
                candidates={members}
                leadBotId={lead?.botId}
                mentionAll={Boolean(chat.memberBotIds?.length)}
                dir={dir}
                running={running}
                draft={state.draft}
                onSend={onSend}
                upload={upload}
              />
            ) : (
              <div className="flex items-center justify-center gap-2 p-2">
                {bots.error ? (
                  <>
                    <FieldHint error role="alert">
                      Bot 列表没取到：{bots.error}
                    </FieldHint>
                    {bots.onRetry && (
                      <Button variant="outline" size="sm" onClick={bots.onRetry}>
                        重试
                      </Button>
                    )}
                  </>
                ) : (
                  <FieldHint role="status">正在读取 Bot 列表</FieldHint>
                )}
              </div>
            )
          }
        >
          {messages.length ? (
            <Conversation
              firstUnread={unread && "firstId" in unread ? unread.firstId : undefined}
              messages={messages}
              variant="group"
              groupBotIds={memberIds}
              dir={dir}
              now={now}
              onFillSecret={onFillSecret}
            />
          ) : (
            <EmptyGroupChat members={members} onMention={mention} />
          )}
        </ChatPane>
      )}
    </div>
  );
}
