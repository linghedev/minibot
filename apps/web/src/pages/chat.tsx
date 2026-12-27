/**
 * 群聊页：成员自己建的对话，里面可以 @ 任意 Bot（PRD C-1、C-2）。
 * 顶栏右边「在这个群聊里说过话的 Bot」从已经取到的消息里算，只取了最新一页时可能不全。
 * 顶栏的群聊名是菜单，可以删除这个群聊；删除后回首页。别人删掉了正开着的这个群聊时（对话列表重取后没有它了），也回首页。
 */
import type { Chat } from "@minibot/protocol/api";
import { useQuery } from "@tanstack/react-query";
import { useState } from "react";
import { Navigate, useNavigate, useParams } from "react-router";
import { LoadError, Loading, NotFound } from "#components/layout/layout.tsx";
import { errorText } from "#lib/errors.ts";
import { usePaths } from "#lib/paths.ts";
import { botQueries } from "#lib/bots/queries.ts";
import { chatQueries, useDeleteChat } from "#lib/chats/queries.ts";
import { useConversation } from "./use-conversation.ts";
import { useNow } from "#lib/use-now.ts";
import type { ChatMenu } from "#views/chat/chat-menu.tsx";
import { GroupChatHeader, GroupChatView } from "#views/chat/group-chat.tsx";

// 顶栏菜单要的东西：删除前的统计在确认弹窗打开时才取，删除成功后回首页。
function useChatMenu(chatId: string): ChatMenu {
  const navigate = useNavigate();
  const paths = usePaths();
  const [asked, setAsked] = useState(false);
  const impact = useQuery({ ...chatQueries.impact(chatId), enabled: asked });
  const bots = useQuery(botQueries.list());
  const remove = useDeleteChat();
  return {
    impact: impact.data
      ? { data: impact.data }
      : {
          error: impact.isError ? errorText(impact.error) : undefined,
          onRetry: () => void impact.refetch(),
        },
    botName: (botId) => bots.data?.find((b) => b.id === botId)?.name,
    onOpen: () => {
      // 第一次打开时由 `enabled` 触发去取；再次打开时内容可能变了，重新取。
      if (asked) void impact.refetch();
      else setAsked(true);
    },
    onDelete: async () => {
      await remove.mutateAsync(chatId);
      void navigate(paths.home, { replace: true });
    },
  };
}

function GroupChat({ chat }: { chat: Extract<Chat, { kind: "group" }> }) {
  const now = useNow(false);
  const c = useConversation(chat.id);
  const menu = useChatMenu(chat.id);
  if (c.loading)
    return (
      <div className="flex h-full flex-col">
        <GroupChatHeader chat={chat} bots={[]} menu={menu} />
        {c.error ? <LoadError what="消息" error={c.error} onRetry={c.retry} /> : <Loading />}
      </div>
    );
  return (
    <GroupChatView
      chat={chat}
      messages={c.messages}
      older={c.older}
      dir={c.dir}
      now={now}
      candidates={c.candidates}
      onSend={c.onSend}
      onFillSecret={c.onFillSecret}
      upload={c.upload}
      menu={menu}
    />
  );
}

/**
 * 群聊页。地址里的 id 不是群聊（是某个 Bot 自己的对话，或者不存在）时显示找不到；
 * 打开时还在、之后从对话列表里消失了（被删除）时回首页。
 */
export function ChatPage() {
  const { chatId } = useParams();
  const paths = usePaths();
  const chats = useQuery(chatQueries.list());
  // 这一页上见过的群聊 id：用来区分「被删掉了」和「地址本来就不对」。
  const [seen, setSeen] = useState<string>();
  if (!chats.data)
    return chats.isError ? (
      <LoadError
        what="这个群聊"
        error={errorText(chats.error)}
        onRetry={() => void chats.refetch()}
      />
    ) : (
      <Loading />
    );
  const chat = chats.data.find((c) => c.id === chatId);
  if (chat?.kind !== "group")
    return seen === chatId ? <Navigate to={paths.home} replace /> : <NotFound what="群聊" />;
  // 渲染时记下来，不用 effect：React 文档里「存上一次渲染的信息」的写法，只在变了的时候设一次。
  if (seen !== chat.id) setSeen(chat.id);
  return <GroupChat key={chat.id} chat={chat} />;
}
