/**
 * 打开着的对话什么时候算读过（D3，PRD C-13）：未读、消息区滚动在底部、标签页可见时，把它读到最后一条消息。
 * 不在底部时来了新消息不算读过，滚到底才算；标签页不可见时不算，回到前台并且在底部时再算。
 *
 * 「是否在底部」由 `ChatPane` 报到 `at-bottom.ts`，判断本身是 `reads.ts` 的 `shouldMarkRead`。
 * 这里会读写请求缓存、发请求，只给页面用。
 */
import type { Message } from "@minibot/protocol/api";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect, useRef, useSyncExternalStore } from "react";
import { useAtBottom } from "./at-bottom.ts";
import { chatQueries, useMarkRead } from "./queries.ts";
import { accountQueries } from "#lib/account/queries.ts";
import { participates } from "./groups.ts";
import { clearUnread, readMark, shouldMarkRead } from "./reads.ts";

function subscribeVisibility(listener: () => void) {
  document.addEventListener("visibilitychange", listener);
  return () => document.removeEventListener("visibilitychange", listener);
}

/** 标签页现在是不是可见。 */
function useVisible(): boolean {
  return useSyncExternalStore(subscribeVisibility, () => document.visibilityState === "visible");
}

/**
 * 对话页用它：条件满足时标记已读。请求发出时先在本地消掉未读标记；请求失败时重新取对话列表，下次条件满足时再试。
 * @param messages 已经取到的消息，从早到晚
 */
export function useMarkReadWhenSeen(chatId: string, messages: readonly Message[]): void {
  const client = useQueryClient();
  const chats = useQuery(chatQueries.list());
  const bottom = useAtBottom(chatId);
  const visible = useVisible();
  const markRead = useMarkRead();
  const { mutate } = markRead;
  const sent = useRef<string>(undefined);
  const chat = chats.data?.find((c) => c.id === chatId);
  const session = client.getQueryData(accountQueries.session().queryKey);
  const unread =
    !!chat?.unread && session?.state === "signedIn" && participates(chat, session.member.id);
  const last = messages.at(-1);
  // 标记里带上对话 id：同一个组件换了对话时不会把上一个对话的标记当成已经发过。
  const mark = unread && last ? `${chatId}|${readMark(last, messages)}` : undefined;
  const lastId = last?.id;

  useEffect(() => {
    if (!lastId || !shouldMarkRead({ unread, atBottom: bottom, visible, mark, sent: sent.current }))
      return;
    sent.current = mark;
    clearUnread(client, chatId);
    mutate(
      { chatId, messageId: lastId },
      {
        onError: () => {
          sent.current = undefined;
          void client.invalidateQueries({ queryKey: chatQueries.list().queryKey });
        },
      },
    );
  }, [client, mutate, chatId, lastId, mark, unread, bottom, visible]);
}
