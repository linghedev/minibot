/** 参与者和旁观者读同一份群聊记录。加入后才能发言，退出或被移出时保留草稿。 */
import { type ReactNode, useMemo, useState } from "react";
import type { Message, UpdateChatBody } from "@minibot/protocol/api";
import { GroupAvatar } from "#components/bots/group-avatar.tsx";
import {
  GroupChatSettingsDialog,
  type GroupChatBots,
} from "#components/bots/group-chat-settings.tsx";
import { Icon } from "#components/graphics/icon.tsx";
import { Button } from "#components/ui/button.tsx";
import { FieldHint } from "#components/ui/input.tsx";
import { WorkingDots } from "#components/status.tsx";
import { ChatPane, type OlderMessages } from "#components/chat/chat-pane.tsx";
import { Composer, type MentionCandidate } from "#components/chat/composer.tsx";
import type { SecretFill } from "#components/chat/secret-card.tsx";
import {
  Conversation,
  type ConversationDirectory,
  lastOwnId,
} from "#components/chat/conversation.tsx";
import type { Send } from "#lib/chats/draft.ts";
import { groupActivity, groupRoster, participates, type GroupChat } from "#lib/chats/groups.ts";
import type { Uploader } from "#lib/chats/attachments.ts";
import { useChatState } from "#components/chat/session.tsx";
import { zh } from "#lib/text/spacing.ts";
import { useAction } from "#lib/use-action.ts";
import { type ChatMenu, ChatTitleMenu } from "./chat-menu.tsx";

/**
 * @param props.messages 已经取到的消息，按时间从早到晚。加载和重试时在顶栏下显示 messageStatus。
 * @param props.candidates 团队 Bot 目录，在交给输入框之前按群名单过滤。
 * @param props.onMembership 加入或退出只改自己的状态。
 * @param props.onSave 保存群聊设置，失败时在弹窗中显示原因。
 * @param props.onStop 按任务编号单独停止普通任务或协作任务。
 */
export function GroupChatView({
  chat,
  bots,
  messages,
  messageStatus,
  memberStatus,
  older,
  dir,
  now,
  candidates,
  onSend,
  onSave,
  onMembership,
  onStop,
  onFillSecret,
  upload,
  menu,
}: {
  chat: GroupChat;
  bots: GroupChatBots;
  messages: readonly Message[];
  messageStatus?: ReactNode;
  memberStatus?: { error: string | undefined; onRetry: () => void };
  older?: OlderMessages;
  dir: ConversationDirectory;
  now: number;
  candidates: readonly MentionCandidate[];
  onSend: Send;
  onSave: (body: UpdateChatBody) => Promise<unknown> | void;
  onMembership: (joined: boolean) => Promise<unknown> | void;
  onStop: (runId: string) => Promise<unknown> | void;
  onFillSecret: (secret: SecretFill) => Promise<unknown> | void;
  upload: Uploader;
  menu?: ChatMenu;
}) {
  const state = useChatState(chat.id);
  const [managing, setManaging] = useState(false);
  const membership = useAction(onMembership);
  const joined = participates(chat, dir.meId);
  const groupDir = useMemo(() => ({ ...dir, group: { joined, onStop } }), [dir, joined, onStop]);
  const members = useMemo(() => [...dir.members.values()], [dir.members]);
  const roster = useMemo(
    () => groupRoster(chat, members, [...dir.bots.values()]),
    [chat, members, dir.bots],
  );
  const memberIds = useMemo(() => new Set(roster.bots.map((bot) => bot.id)), [roster.bots]);
  const choices = useMemo(
    () => candidates.filter((bot) => memberIds.has(bot.botId)),
    [candidates, memberIds],
  );
  const lead = roster.bots.find((bot) => bot.id === chat.leadBotId);
  const { active, running } = groupActivity(messages);
  const names = [...active].flatMap((id) => dir.bots.get(id)?.name ?? []);
  const mode = !roster.bots.length
    ? ""
    : chat.autoReply
      ? "自动接话"
      : lead
        ? zh`负责人：${lead.name}`
        : "仅点名或引用";
  const summary = `${roster.people.length} 人 · ${roster.bots.length} 位 Bot`;
  const complete = "data" in bots && dir.members.has(dir.meId);

  return (
    <div className="flex h-full min-w-0 flex-col">
      <header className="flex min-h-15 shrink-0 items-center gap-2.5 border-b px-3 py-1.5 sm:px-4 md:px-5">
        <GroupAvatar name={chat.name} {...roster} />
        <div className="flex min-w-0 flex-1 flex-col">
          <ChatTitleMenu
            name={chat.name}
            menu={menu}
            onManage={() => setManaging(true)}
            onLeave={joined && !membership.pending ? () => void membership.run(false) : undefined}
          />
          <div
            role="status"
            className="flex min-w-0 items-center gap-1.5 text-label-sm text-muted-foreground"
          >
            {complete && <span className="shrink-0 tabular-nums">{summary}</span>}
            {membership.pending && joined ? (
              <span>正在退出</span>
            ) : names.length ? (
              <>
                <WorkingDots className="text-brand" />
                <span
                  className="truncate"
                  title={names.join("、")}
                >{zh`${names.join("、")}正在处理`}</span>
              </>
            ) : (
              mode && (
                <span className="truncate" title={mode}>
                  · {mode}
                </span>
              )
            )}
          </div>
        </div>
        <GroupChatSettingsDialog
          open={managing}
          onOpenChange={setManaging}
          bots={bots}
          members={dir.members.has(dir.meId) ? { data: members } : (memberStatus ?? {})}
          meId={dir.meId}
          mode={{ kind: "edit", chat, onSave }}
          trigger={
            <Button variant="outline" aria-label="管理群聊" title="管理群聊" className="px-2.5">
              <Icon name="settings" />
              <span className="hidden sm:inline">管理群聊</span>
            </Button>
          }
        />
      </header>
      {membership.error && (
        <FieldHint className="px-4 py-2 text-center" error role="alert">
          {membership.error}
        </FieldHint>
      )}
      {messageStatus ?? (
        <ChatPane
          state={state}
          older={older}
          firstId={messages[0]?.id}
          ownId={lastOwnId(messages, dir.meId)}
          footer={
            !joined ? (
              <div className="flex flex-wrap items-center justify-center gap-3 border-t pt-4">
                <FieldHint>加入后可以发消息、接收提醒。</FieldHint>
                <Button disabled={membership.pending} onClick={() => void membership.run(true)}>
                  {membership.pending ? "正在加入" : "加入群聊"}
                </Button>
              </div>
            ) : "data" in bots ? (
              <Composer
                placeholder={choices.length ? "发消息，@ 成员或 Bot" : "发消息，@ 成员"}
                candidates={choices}
                people={roster.people}
                leadBotId={lead?.id}
                mentionAll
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
                    <Button variant="outline" size="sm" onClick={bots.onRetry}>
                      重试
                    </Button>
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
              messages={messages}
              variant="group"
              groupBotIds={memberIds}
              dir={groupDir}
              now={now}
              onFillSecret={onFillSecret}
            />
          ) : (
            <div className="flex flex-col items-center gap-2 px-2 py-12 text-center">
              <h2 className="text-title">还没有消息</h2>
              <p className="max-w-sm text-body-sm text-muted-foreground wrap-anywhere">
                {[...roster.people, ...roster.bots].map((item) => item.name).join("、")}
              </p>
            </div>
          )}
        </ChatPane>
      )}
    </div>
  );
}
