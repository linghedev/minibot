/**
 * 对话的取法和改法（PRD C-1 ～ C-4、D3）：对话列表、群聊管理、消息分页、发送和标记已读。
 * 消息缓存的结构见 `messages.ts`；执行中的回复由 `/ws` 的事件往缓存里追加（`lib/live/events.ts`）。
 * 未读状态本身在对话列表里，`read` 事件怎么改缓存在 `reads.ts`。
 */
import type {
  ComparisonBody,
  InboxUpdate,
  CreateChatBody,
  RetryMessageBody,
  SendMessageBody,
  UpdateChatBody,
} from "@minibot/protocol/api";
import {
  infiniteQueryOptions,
  queryOptions,
  useMutation,
  useQuery,
  useQueryClient,
} from "@tanstack/react-query";
import { api } from "#lib/api.ts";
import { insertMessage, olderCursor } from "./messages.ts";

/** 对话这一类数据的查询。`allMessages` 只有键，是每个对话的消息的键的前缀；其余的直接交给 `useQuery`。 */
export const chatQueries = {
  inbox: (memberId: string) =>
    queryOptions({
      queryKey: ["inbox", memberId] as const,
      queryFn: () => api("GET /api/inbox"),
      enabled: !!memberId,
      staleTime: 0,
    }),
  /** 对话列表：每个 Bot 自己的对话和全部群聊。 */
  list: () => queryOptions({ queryKey: ["chats"] as const, queryFn: () => api("GET /api/chats") }),
  /** 搜索只查已保存的正文。切换关键词后释放上一次的结果，避免在客户端保留整份搜索历史。 */
  search: (q: string, chatId?: string) =>
    infiniteQueryOptions({
      queryKey: ["messageSearch", q, chatId] as const,
      queryFn: ({ pageParam }) =>
        api("GET /api/chats/search", { query: { q, chatId, before: pageParam } }),
      initialPageParam: undefined as string | undefined,
      getNextPageParam: (page) => (page.hasMore ? page.items.at(-1)?.id : undefined),
      enabled: Boolean(q),
      gcTime: 0,
      staleTime: 0,
    }),
  allMessages: () => ["messages"] as const,
  /**
   * 一个对话里的消息，分页：第一页是最新的 50 条，`fetchNextPage` 往前取更早的一页。
   * 数据由 `/ws` 的事件保持最新，不用定时重取；断线重连后整份重取（`refreshAfterConnect`），已经翻过的页一起重取。
   */
  messages: (chatId: string) =>
    infiniteQueryOptions({
      queryKey: [...chatQueries.allMessages(), chatId] as const,
      queryFn: ({ pageParam }) =>
        api("GET /api/chats/:id/messages", {
          params: { id: chatId },
          query: pageParam === undefined ? {} : { before: pageParam },
        }),
      initialPageParam: undefined as string | undefined,
      getNextPageParam: olderCursor,
      // 切回一个看过的对话时不重取：事件一直在改它，重取只会把翻过的页全部再取一遍。
      staleTime: Infinity,
    }),
  /** 删除一个群聊会一起删掉什么（消息条数、发到这里的例行任务），确认弹窗打开时取；每次打开都重新取。 */
  impact: (chatId: string) =>
    queryOptions({
      queryKey: ["chatImpact", chatId] as const,
      queryFn: () => api("GET /api/chats/:id/impact", { params: { id: chatId } }),
      staleTime: 0,
      gcTime: 0,
    }),
};

/** 新建群聊。成功后把它加进列表。 */
export function useCreateChat() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: (body: CreateChatBody) => api("POST /api/chats", { body }),
    onSuccess: (chat) =>
      client.setQueryData(chatQueries.list().queryKey, (chats) =>
        chats && !chats.some((c) => c.id === chat.id) ? [...chats, chat] : chats,
      ),
  });
}

/** 保存群聊设置，保留缓存里可能已由实时事件更新的消息摘要和未读状态。 */
export function useUpdateChat(id: string) {
  const client = useQueryClient();
  return useMutation({
    mutationFn: (body: UpdateChatBody) => api("PATCH /api/chats/:id", { params: { id }, body }),
    onSuccess: (chat) => {
      if (chat.kind !== "group") return;
      const { name, memberBotIds, leadBotId } = chat;
      client.setQueryData(chatQueries.list().queryKey, (chats) =>
        chats?.map((item) =>
          item.id === chat.id && item.kind === "group"
            ? { ...item, name, memberBotIds, leadBotId }
            : item,
        ),
      );
    },
  });
}

/**
 * 在一个对话里发一条消息。成功后直接把这条消息加进缓存；同一条消息随后还会从 `/ws` 来一次，按 id 去重。
 * 失败时抛 `ApiFailure`，原因由调用方显示在输入框旁边。
 */
export function useSendMessage(chatId: string) {
  const client = useQueryClient();
  return useMutation({
    mutationFn: (body: SendMessageBody) =>
      api("POST /api/chats/:id/messages", { params: { id: chatId }, body }),
    onSuccess: (message) =>
      client.setQueryData(
        chatQueries.messages(chatId).queryKey,
        (data) => data && insertMessage(data, message),
      ),
  });
}

/** 重试只更新原回复。正常由 run 事件切换任务，响应先到或错过事件时再取一次。 */
export function useRetryMessage(chatId: string) {
  const client = useQueryClient();
  return useMutation({
    mutationFn: ({ id, body }: { id: string; body: RetryMessageBody }) =>
      api("POST /api/messages/:id/retry", { params: { id }, body }),
    onSettled: (_, _error, { id, body }) => {
      const queryKey = chatQueries.messages(chatId).queryKey;
      const data = client.getQueryData(queryKey);
      if (
        data?.pages.some((page) =>
          page.messages.some(
            (message) => message.id === id && (message.run?.id ?? null) === body.runId,
          ),
        )
      )
        return client.invalidateQueries({ queryKey });
    },
  });
}

/**
 * 删除一个群聊。成功后从对话列表里拿掉它、丢掉它的消息；被删掉的例行任务所在的 Bot 的列表由 `changed: routines` 重取。
 * 跳转由调用方做。
 */
export function useDeleteChat() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: (chatId: string) => api("DELETE /api/chats/:id", { params: { id: chatId } }),
    onSuccess: (_, chatId) => {
      client.setQueryData(chatQueries.list().queryKey, (chats) =>
        chats?.filter((c) => c.id !== chatId),
      );
      client.removeQueries({ queryKey: chatQueries.messages(chatId).queryKey });
    },
  });
}

/**
 * 把一条对话读到某条消息。成功后对话列表的变化从 `/ws` 的 `read` 事件来，这里不改缓存；
 * 调用方在发请求时先把本地的未读标记消掉（`use-read-tracking.ts`）。
 */
export function useMarkRead() {
  return useMutation({
    mutationFn: ({ chatId, messageId }: { chatId: string; messageId: string }) =>
      api("POST /api/chats/:id/read", { params: { id: chatId }, body: { messageId } }),
  });
}

/** 只在查看候选且还有任务时轮询，按成员区分私有结果。 */
export function useComparison(chatId: string, memberId: string, open: boolean) {
  const client = useQueryClient();
  const params = { id: chatId };
  const queryKey = ["comparison", chatId, memberId];
  const query = useQuery({
    queryKey,
    enabled: open && !!memberId,
    staleTime: 0,
    queryFn: () => api("GET /api/chats/:id/comparison", { params }),
    refetchInterval: (q) =>
      q.state.data?.answers.some((a) => a.status === "running") ? 750 : false,
  });
  const change = useMutation({
    mutationFn: (body: ComparisonBody) => api("POST /api/chats/:id/comparison", { params, body }),
    onSuccess: async (data) => {
      await client.cancelQueries({ queryKey });
      client.setQueryData(queryKey, data);
      if (data.chosen)
        await client.invalidateQueries({ queryKey: chatQueries.messages(chatId).queryKey });
    },
    onError: () => client.invalidateQueries({ queryKey }),
  });
  return {
    round: query.data,
    error: query.error,
    reload: query.refetch,
    change: change.mutateAsync,
  };
}

/** 处理状态保存在当前账号下，成功后列表和侧栏一起刷新。 */
export function useMarkInbox(memberId: string) {
  const client = useQueryClient();
  return useMutation({
    mutationFn: ({ id, body }: { id: string; body: InboxUpdate }) =>
      api("POST /api/inbox/:id", { params: { id }, body }),
    onSuccess: () => client.invalidateQueries({ queryKey: chatQueries.inbox(memberId).queryKey }),
  });
}
