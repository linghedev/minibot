/**
 * 群聊页从对话列表读取群聊设置，取团队 Bot 和消息交给群聊界面。
 * 群聊关闭或被其他成员删除后，当前成员回到首页。
 */
import { ChatExport } from "./chat-export.tsx";
import type { Chat } from "@minibot/protocol/api";
import { useQuery } from "@tanstack/react-query";
import { useState } from "react";
import { Navigate, useNavigate, useParams } from "react-router";
import { LoadError, Loading, NotFound } from "#components/layout/layout.tsx";
import { errorText } from "#lib/errors.ts";
import { usePaths } from "#lib/paths.ts";
import { botQueries } from "#lib/bots/queries.ts";
import { chatQueries, useDeleteChat, useUpdateChat } from "#lib/chats/queries.ts";
import { usePolls } from "#lib/chats/polls.ts";
import { ConversationSearch } from "./conversation-search.tsx";
import { useBranchConversation } from "./branch.tsx";
import { useNow } from "#lib/use-now.ts";
import type { ChatMenu } from "#views/chat/chat-menu.tsx";
import { GroupChatView } from "#views/chat/group-chat.tsx";

// 顶栏菜单要的东西：删除前的统计在确认弹窗打开时才取，删除成功后回首页。
function useChatMenu(chatId: string, botName: ChatMenu["botName"]): ChatMenu {
  const navigate = useNavigate();
  const paths = usePaths();
  const [asked, setAsked] = useState(false);
  const impact = useQuery({ ...chatQueries.impact(chatId), enabled: asked });
  const remove = useDeleteChat();
  return {
    impact: impact.data
      ? { data: impact.data }
      : {
          error: impact.isError ? errorText(impact.error) : undefined,
          onRetry: () => void impact.refetch(),
        },
    botName,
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
  const c = useBranchConversation(chat.id, chat.memberBotIds);
  const polls = usePolls(chat.id, c.dir.meId);
  const menu = useChatMenu(chat.id, (id) => c.dir.bots.get(id)?.name);
  const bots = useQuery(botQueries.list());
  const save = useUpdateChat(chat.id);
  const messageStatus = c.loading ? (
    c.error ? (
      <LoadError what="消息" error={c.error} onRetry={c.retry} />
    ) : (
      <Loading />
    )
  ) : undefined;
  return (
    <GroupChatView
      exportAction={<ChatExport chatId={chat.id} title={chat.name} />}
      search={<ConversationSearch chatId={chat.id} />}
      chat={chat}
      bots={
        bots.data
          ? { data: bots.data }
          : {
              error: bots.isError ? errorText(bots.error) : undefined,
              onRetry: () => void bots.refetch(),
            }
      }
      messages={c.messages}
      messageStatus={messageStatus}
      older={c.older}
      unread={c.unread}
      dir={c.dir}
      now={now}
      candidates={c.candidates}
      onSend={c.onSend}
      onSave={save.mutateAsync}
      onFillSecret={c.onFillSecret}
      upload={c.upload}
      polls={polls}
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
