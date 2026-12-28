/**
 * Bot 页常驻的对话（PRD C-1 ~ C-8）。只接收数据和回调，不取数据：正式页面和设计稿（`/design`）共用它。
 * 消息由当前 Bot 接收，正文可以 @ 其他 Bot，请它联系同事。它执行时再发一条等于插话。
 * 和 GrokBot 一样是一条连续的长对话，没有「新话题」；上下文怎么带由 server 决定。
 */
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
import { EmptyState } from "#components/layout/layout.tsx";
import { Button } from "#components/ui/button.tsx";
import type { Bot, Message } from "@minibot/protocol/api";
import type { Send } from "#lib/chats/draft.ts";
import type { Uploader } from "#lib/chats/attachments.ts";

import { useChatState } from "#components/chat/session.tsx";
import { workspaceStatus } from "#lib/bots/workspace.ts";
import { zh } from "#lib/text/spacing.ts";

const SUGGESTIONS = ["你能帮我做什么？", "帮我拟一份周会议程", "每个工作日 9 点提醒我整理待办"];

/**
 * @param props.running 这个 Bot 此刻在这个对话里有没有任务在执行（在别的对话里执行不算），决定输入框的提示
 * @param props.messages 已经取到的消息，按时间从早到晚
 * @param props.older 还有更早的消息时怎么取；不给时不分页
 * @param props.onSend 发一条消息。返回 Promise 时等它的结果，失败的原因显示在输入框上面，写的内容不清空
 * @param props.onFillSecret 保存凭证卡片里填的值；要是稳定的函数（见 `Conversation`）
 * @param props.upload 上传一个附件，见 `Composer`
 */
export function BotChatView({
  bot,
  candidates,
  running,
  messages,
  older,
  unread,
  dir,
  now,
  onSend,
  onFillSecret,
  upload,
}: {
  bot: Bot;
  candidates: readonly MentionCandidate[];
  running: boolean;
  messages: readonly Message[];
  older?: OlderMessages;
  unread?: UnreadPosition;
  dir: ConversationDirectory;
  now: number;
  onSend: Send;
  onFillSecret: (secret: SecretFill) => Promise<unknown> | void;
  upload: Uploader;
}) {
  const state = useChatState(bot.chatId);
  const footer = (
    <div className="flex flex-col gap-2">
      <Composer
        messages={messages}
        dir={dir}
        botId={bot.id}
        candidates={candidates.filter((other) => other.botId !== bot.id)}
        running={new Set(running ? [bot.id] : [])}
        placeholder={running ? zh`${bot.name}还在做，可以接着补充` : zh`跟${bot.name}说点什么`}
        draft={state.draft}
        onSend={onSend}
        upload={upload}
      />
    </div>
  );
  return (
    <>
      <div className="flex justify-end px-3">
        <ChatResources
          key={bot.chatId}
          botId={bot.id}
          chatId={bot.chatId}
          messages={messages}
          dir={dir}
          history={older?.history}
        />
      </div>
      <ChatPane
        header={<PinnedMessages dir={dir} chatId={bot.chatId} botId={bot.id} />}
        unread={unread}
        state={state}
        footer={footer}
        older={older}
        firstId={messages[0]?.id}
        ownId={lastOwnId(messages, dir.meId)}
      >
        {messages.length === 0 ? (
          <EmptyState botId={bot.id} title={bot.name}>
            <p>告诉它负责什么、要注意什么，它会自己记住。</p>
            {workspaceStatus(bot) === "ready" && (
              <div className="mt-4 flex flex-wrap justify-center gap-2">
                {SUGGESTIONS.map((text) => (
                  <Button
                    key={text}
                    variant="outline"
                    size="sm"
                    onClick={() => state.draft.prepare("快捷提问", text)}
                  >
                    {text}
                  </Button>
                ))}
              </div>
            )}
          </EmptyState>
        ) : (
          <Conversation
            firstUnread={unread && "firstId" in unread ? unread.firstId : undefined}
            messages={messages}
            variant="bot"
            dir={dir}
            now={now}
            onFillSecret={onFillSecret}
          />
        )}
      </ChatPane>
    </>
  );
}
