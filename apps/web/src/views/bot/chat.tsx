/**
 * Bot 页常驻的对话（PRD C-1 ~ C-8）。只接收数据和回调，不取数据：正式页面和设计稿（`/design`）共用它。
 * 在这里发的消息都是给这个 Bot 的，不用 @。它执行时再发一条等于插话。
 * 和 GrokBot 一样是一条连续的长对话，没有「新话题」；上下文怎么带由 server 决定。
 */
import { ChatPane, type OlderMessages } from "#components/chat/chat-pane.tsx";
import { Composer } from "#components/chat/composer.tsx";
import type { SecretFill } from "#components/chat/secret-card.tsx";
import {
  Conversation,
  type ConversationDirectory,
  lastOwnId,
} from "#components/chat/conversation.tsx";
import { EmptyState } from "#components/layout/layout.tsx";
import { Button } from "#components/ui/button.tsx";
import type { Bot, Machine, Message } from "@minibot/protocol/api";
import { useSyncExternalStore } from "react";
import { Link } from "react-router";
import type { Uploader } from "#lib/chats/attachments.ts";
import { usePaths } from "#lib/paths.ts";
import { useChatState } from "#components/chat/session.tsx";
import { zh } from "#lib/text/spacing.ts";

const SUGGESTIONS = ["你能帮我做什么？", "帮我拟一份周会议程", "每个工作日 9 点提醒我整理待办"];

/**
 * @param props.running 这个 Bot 此刻在这个对话里有没有任务在执行（在别的对话里执行不算），决定输入框的提示
 * @param props.messages 已经取到的消息，按时间从早到晚
 * @param props.older 还有更早的消息时怎么取；不给时不分页
 * @param props.onSend 发一条消息。返回 Promise 时等它的结果，失败的原因显示在输入框上面，写的内容不清空
 * @param props.onStop 停止一次任务；要是稳定的函数（见 `Conversation`）
 * @param props.onFillSecret 保存凭证卡片里填的值；要是稳定的函数（见 `Conversation`）
 * @param props.upload 上传一个附件，见 `Composer`
 */
export function BotChatView({
  bot,
  machine,
  running,
  messages,
  older,
  dir,
  now,
  onSend,
  onStop,
  onFillSecret,
  upload,
}: {
  bot: Bot;
  machine?: Machine | undefined;
  running: boolean;
  messages: readonly Message[];
  older?: OlderMessages;
  dir: ConversationDirectory;
  now: number;
  onSend: (text: string, attachments: string[]) => Promise<unknown> | void;
  onStop: (runId: string) => Promise<unknown> | void;
  onFillSecret: (secret: SecretFill) => Promise<unknown> | void;
  upload: Uploader;
}) {
  const state = useChatState(bot.chatId);
  const pending = useSyncExternalStore(state.draft.subscribe, () => state.draft.snapshot().pending);
  const paths = usePaths();
  const footer = (
    <div className="flex flex-col gap-2">
      {!machine && (
        <p className="text-center text-label-sm text-muted-foreground">
          它还没有安排机器，发的消息它会直接回复「还没有安排机器」。
        </p>
      )}
      {machine && !machine.online && (
        <p className="text-center text-label-sm text-muted-foreground">
          {zh`${machine.name}离线`}，发的消息它暂时收不到，会直接回复「机器离线」。
        </p>
      )}
      <Composer
        dir={dir}
        botId={bot.id}
        placeholder={running ? zh`${bot.name}还在做，可以接着补充` : zh`跟${bot.name}说点什么`}
        draft={state.draft}
        onSend={onSend}
        upload={upload}
      />
    </div>
  );
  return (
    <ChatPane
      state={state}
      footer={footer}
      older={older}
      firstId={messages[0]?.id}
      ownId={lastOwnId(messages, dir.meId)}
    >
      {messages.length === 0 ? (
        <EmptyState botId={bot.id} title={bot.name}>
          <p>告诉它负责什么、要注意什么，它会自己记住。</p>
          {!machine && (
            <p>
              它还没有机器，到
              <Link to={paths.botSettings(bot.id)} className="text-foreground underline">
                「设置」
              </Link>
              里给它选一台才能干活。
            </p>
          )}
          {machine && (
            <div className="mt-4 flex flex-wrap justify-center gap-2">
              {SUGGESTIONS.map((text) => (
                <Button
                  key={text}
                  variant="outline"
                  size="sm"
                  disabled={pending}
                  onClick={() => void state.draft.send(onSend, text)}
                >
                  {text}
                </Button>
              ))}
            </div>
          )}
        </EmptyState>
      ) : (
        <Conversation
          messages={messages}
          variant="bot"
          dir={dir}
          now={now}
          onStop={onStop}
          onFillSecret={onFillSecret}
        />
      )}
    </ChatPane>
  );
}
