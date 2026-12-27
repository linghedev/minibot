/**
 * 群聊（PRD C-1、C-2）：一条按时间排列的消息流，没有线程。只接收数据和回调，不取数据：正式页面和设计稿共用它。
 * 在这里发消息要 @ 一个或几个 Bot 才会有 Bot 来做；Bot 正在这个群聊里执行时再 @ 它，等于插话（PRD C-4）。
 */
import { BotAvatar } from "#components/graphics/bot-avatar.tsx";
import { ChatPane, type OlderMessages } from "#components/chat/chat-pane.tsx";
import { Composer, type MentionCandidate } from "#components/chat/composer.tsx";
import type { SecretFill } from "#components/chat/secret-card.tsx";
import {
  Conversation,
  type ConversationDirectory,
  lastOwnId,
} from "#components/chat/conversation.tsx";
import type { Chat, Message } from "@minibot/protocol/api";
import type { Send } from "#lib/chats/draft.ts";
import type { Uploader } from "#lib/chats/attachments.ts";
import { useChatState } from "#components/chat/session.tsx";
import { type ChatMenu, ChatTitleMenu } from "./chat-menu.tsx";

type GroupChat = Extract<Chat, { kind: "group" }>;

/** 顶栏最多画几个 Bot 的头像，多出来的写成「+2」。 */
const MAX_AVATARS = 5;

/**
 * 群聊的顶栏：`#`、群聊名，右边是在这个群聊里说过话的 Bot 的头像。
 * @param props.bots 说过话的 Bot，按出现的先后；`offline` 是它所在的机器离线
 * @param props.menu 给了就把群聊名做成菜单（删除这个群聊）
 */
export function GroupChatHeader({
  chat,
  bots,
  menu,
}: {
  chat: GroupChat;
  bots: readonly { id: string; name: string; offline: boolean }[];
  menu?: ChatMenu | undefined;
}) {
  const names = bots.map((b) => b.name).join("、");
  return (
    <header className="flex h-14 shrink-0 items-center gap-2 border-b px-4 md:px-5">
      <span className="inline-flex size-7 items-center justify-center rounded-full border bg-card">
        #
      </span>
      <ChatTitleMenu name={chat.name} menu={menu} />
      {bots.length > 0 && (
        <div
          role="img"
          aria-label={`在这个群聊里说过话的 Bot：${names}`}
          title={names}
          className="flex shrink-0 items-center gap-1.5 text-label-sm text-muted-foreground"
        >
          <span className="flex -space-x-1.5">
            {bots.slice(0, MAX_AVATARS).map((b) => (
              <BotAvatar key={b.id} id={b.id} size={28} mood={b.offline ? "offline" : "idle"} />
            ))}
          </span>
          {bots.length > MAX_AVATARS && <span>+{bots.length - MAX_AVATARS}</span>}
        </div>
      )}
    </header>
  );
}

/**
 * @param props.messages 已经取到的消息，按时间从早到晚。顶栏的 Bot 头像从这些消息里算，只取了最新一页时可能不全
 * @param props.older 还有更早的消息时怎么取；不给时不分页
 * @param props.onSend 发一条消息；里面 @ 到的 Bot 由调用方唤醒。返回 Promise 时等它的结果，失败的原因显示在输入框上面
 * @param props.onFillSecret 保存凭证卡片里填的值；要是稳定的函数（见 `Conversation`）
 * @param props.upload 上传一个附件，见 `Composer`
 * @param props.menu 顶栏的群聊菜单，见 `GroupChatHeader`
 */
export function GroupChatView({
  chat,
  messages,
  older,
  dir,
  now,
  candidates,
  onSend,
  onFillSecret,
  upload,
  menu,
}: {
  chat: GroupChat;
  messages: readonly Message[];
  older?: OlderMessages;
  dir: ConversationDirectory;
  now: number;
  candidates: readonly MentionCandidate[];
  onSend: Send;
  onFillSecret: (secret: SecretFill) => Promise<unknown> | void;
  upload: Uploader;
  menu?: ChatMenu;
}) {
  const state = useChatState(chat.id);
  const botIds = [
    ...new Set(
      messages.flatMap((m) =>
        m.author.kind === "member" ? [] : [m.author.kind === "bot" ? m.author.id : m.author.botId],
      ),
    ),
  ];
  return (
    <div className="flex h-full flex-col">
      <GroupChatHeader
        chat={chat}
        bots={botIds.map((id) => ({
          id,
          name: dir.bots.get(id)?.name ?? "已删除的 Bot",
          offline: dir.offline.has(id),
        }))}
        menu={menu}
      />
      <ChatPane
        state={state}
        older={older}
        firstId={messages[0]?.id}
        ownId={lastOwnId(messages, dir.meId)}
        footer={
          <Composer
            placeholder="@ 一个 Bot 让它来做"
            candidates={candidates}
            dir={dir}
            running={
              new Set(
                messages.flatMap((m) =>
                  m.author.kind === "bot" && !m.fireId && m.run?.status === "running"
                    ? [m.author.id]
                    : [],
                ),
              )
            }
            draft={state.draft}
            onSend={onSend}
            upload={upload}
          />
        }
      >
        {messages.length === 0 ? (
          <p className="py-12 text-center text-body-sm text-muted-foreground">
            还没有消息。在下面写要做的事，@ 一个或几个 Bot 让它们来做。
          </p>
        ) : (
          <Conversation
            messages={messages}
            variant="group"
            dir={dir}
            now={now}
            onFillSecret={onFillSecret}
          />
        )}
      </ChatPane>
    </div>
  );
}
