/**
 * 对话的取法和改法（PRD C-1 ～ C-4、D3）：对话列表、群聊管理、消息分页、发送和标记已读。
 * 消息缓存的结构见 `messages.ts`；执行中的回复由 `/ws` 的事件往缓存里追加（`lib/live/events.ts`）。
 * 未读状态本身在对话列表里，`read` 事件怎么改缓存在 `reads.ts`。
 */
import { useState, useMemo } from "react";
import { errorText } from "#lib/errors.ts";
import type {
  ComparisonBody,
  InboxUpdate,
  CreateChatBody,
  MessageReceipt,
  ReviseMessageBody,
  OpenBranch,
  ForwardMessageBody,
  ReactionBody,
  SetPinBody,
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
import { chatResources, type ChatResource } from "./resources.ts";
import { flattenMessages, insertMessage, olderCursor } from "./messages.ts";

function receiptMap(rows: MessageReceipt[]) {
  return new Map(rows.map((row) => [row.messageId, row]));
}

/** 只提交看过的消息，不改变对话的未读标记。 */
export function useReportSeen(chatId: string) {
  return useMutation({
    mutationFn: (messageIds: string[]) =>
      api("POST /api/chats/:id/receipts", { params: { id: chatId }, body: { messageIds } }),
    retry: 2,
  });
}
import { reviseMessage } from "./messages.ts";
import { withReaction, updateMessage } from "./messages.ts";

/** 对话这一类数据的查询。`allMessages` 只有键，是每个对话的消息的键的前缀；其余的直接交给 `useQuery`。 */
export const chatQueries = {
  inbox: (memberId: string) =>
    queryOptions({
      queryKey: ["inbox", memberId] as const,
      queryFn: () => api("GET /api/inbox"),
      enabled: !!memberId,
      staleTime: 0,
    }),
  /** 全局结果含文件片段，离开搜索后立即释放。 */
  global: (q: string) =>
    queryOptions({
      queryKey: ["globalSearch", q],
      queryFn: () => api("GET /api/search", { query: { q } }),
      enabled: Boolean(q),
      gcTime: 0,
      staleTime: 0,
    }),
  /** 对话列表：每个 Bot 自己的对话和全部群聊。 */
  list: () => queryOptions({ queryKey: ["chats"] as const, queryFn: () => api("GET /api/chats") }),
  /** 消息或已读位置改变后重新统计，翻到更早的页不影响总数。 */
  unread: (chatId: string, readAt: number | undefined, mark: string | undefined) =>
    queryOptions({
      queryKey: ["unread", chatId, readAt, mark] as const,
      queryFn: () => api("GET /api/chats/:id/unread", { params: { id: chatId } }),
      enabled: !!mark,
      gcTime: 0,
      staleTime: 0,
    }),
  /** 搜索只查已保存的正文。切换关键词后释放上一次的结果，避免在客户端保留整份搜索历史。 */
  allSearches: () => ["messageSearch"] as const,
  search: (q: string, chatId?: string) =>
    infiniteQueryOptions({
      queryKey: [...chatQueries.allSearches(), q, chatId] as const,
      queryFn: ({ pageParam }) =>
        api("GET /api/chats/search", { query: { q, chatId, before: pageParam } }),
      initialPageParam: undefined as string | undefined,
      getNextPageParam: (page) => (page.hasMore ? page.items.at(-1)?.id : undefined),
      enabled: Boolean(q),
      gcTime: 0,
      staleTime: 0,
    }),
  /** 弹窗单独读取尚未显示的历史，不把所有消息插入聊天区。关闭时取消剩余请求。 */
  resources: (chatId: string, before: string) =>
    queryOptions({
      queryKey: ["chatResources", chatId, before],
      enabled: !!before,
      gcTime: 0,
      retry: false,
      queryFn: async ({ signal }) => {
        const items: ChatResource[] = [];
        let cursor: string | undefined = before;
        while (cursor) {
          const page = await api("GET /api/chats/:id/messages", {
            params: { id: chatId },
            query: { before: cursor },
            signal,
          });
          items.push(...chatResources(page.messages));
          cursor = olderCursor(page);
        }
        return items;
      },
    }),
  receipts: (chatId: string, memberId: string) =>
    queryOptions({
      queryKey: ["receipts", chatId, memberId] as const,
      queryFn: () => api("GET /api/chats/:id/receipts", { params: { id: chatId } }),
      enabled: !!memberId,
      gcTime: 0,
      select: receiptMap,
    }),
  branches: (id: string) =>
    queryOptions({
      queryKey: ["chats", "branches", id] as const,
      queryFn: () => api("GET /api/chats/:id/branches", { params: { id } }),
    }),
  pins: (id: string) =>
    queryOptions({
      queryKey: ["pins", id] as const,
      queryFn: () => api("GET /api/chats/:id/pins", { params: { id } }),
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
  /** 导出单独读取各页，不改对话滚动位置。读取失败时整次重试，避免把部分历史当成完整对话。 */
  exportHistory: (chatId: string) =>
    queryOptions({
      queryKey: ["chatExport", chatId] as const,
      gcTime: 0,
      staleTime: Infinity,
      retry: false,
      queryFn: async ({ signal }) => {
        const pages = [];
        let before: string | undefined;
        do {
          const page = await api("GET /api/chats/:id/messages", {
            params: { id: chatId },
            query: { before, limit: 200 },
            signal,
          });
          pages.push(page);
          before = olderCursor(page);
        } while (before);
        return flattenMessages({ pages, pageParams: [] });
      },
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

/** 直接更新原消息和当前已加载的引用，断线时也能看到保存结果。 */
export function useReviseMessage() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: ({ id, body }: { id: string; body: ReviseMessageBody }) =>
      api("PATCH /api/messages/:id", { params: { id }, body }),
    onSuccess: (message) =>
      client.setQueryData(
        chatQueries.messages(message.chatId).queryKey,
        (data) => data && reviseMessage(data, message),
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

/** 只在列表打开时刷新个人草稿，关闭后释放缓存。 */
export function useScheduledMessages(chatId: string, memberId: string) {
  const [open, setOpen] = useState(false);
  const { data, error, refetch } = useQuery({
    queryKey: ["scheduledMessages", memberId],
    queryFn: () => api("GET /api/scheduled-messages"),
    enabled: open && !!memberId,
    gcTime: 0,
    refetchInterval: open ? 3000 : false,
  });
  return useMemo(
    () => ({
      open,
      setOpen,
      items: data,
      error: error ? errorText(error) : undefined,
      retry: () => void refetch(),
      async create(body: SendMessageBody, sendAt: number) {
        await api("POST /api/chats/:id/scheduled-messages", {
          params: { id: chatId },
          body: { body, sendAt },
        });
        await refetch();
      },
      async change(id: string, sendAt?: number) {
        try {
          if (sendAt === undefined)
            await api("DELETE /api/scheduled-messages/:id", { params: { id } });
          else await api("PATCH /api/scheduled-messages/:id", { params: { id }, body: { sendAt } });
        } finally {
          await refetch();
        }
      },
    }),
    [open, data, error, refetch, chatId],
  );
}

/** 分支操作完成后同步所在对话。写回的消息与实时事件按 id 合并。 */
export function useBranchActions(parentId: string) {
  const client = useQueryClient();
  const refresh = () =>
    client.invalidateQueries({ queryKey: chatQueries.branches(parentId).queryKey });
  const open = useMutation({
    mutationFn: (body: OpenBranch) =>
      api("POST /api/chats/:id/branches", { params: { id: parentId }, body }),
    onSuccess: refresh,
  });
  const resolve = useMutation({
    mutationFn: ({ id, resolved }: { id: string; resolved: boolean }) =>
      api("PATCH /api/branches/:id", { params: { id }, body: { resolved } }),
    onSuccess: refresh,
  });
  const conclude = useMutation({
    mutationFn: ({ id, messageId }: { id: string; messageId: string }) =>
      api("POST /api/branches/:id/conclusion", { params: { id }, body: { messageId } }),
    onSuccess: (message) =>
      client.setQueryData(
        chatQueries.messages(parentId).queryKey,
        (data) => data && insertMessage(data, message),
      ),
  });
  return { open: open.mutateAsync, resolve: resolve.mutateAsync, conclude: conclude.mutateAsync };
}

/** 已打开过的目标直接补入消息，重复的实时事件按消息编号合并。 */
export function useForwardMessage() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: ({ id, body }: { id: string; body: ForwardMessageBody }) =>
      api("POST /api/messages/:id/forward", { params: { id }, body }),
    onSuccess(messages) {
      for (const message of messages)
        client.setQueryData(
          chatQueries.messages(message.chatId).queryKey,
          (data) => data && insertMessage(data, message),
        );
      void client.invalidateQueries({ queryKey: chatQueries.list().queryKey });
    },
  });
}

/** 断线期间仍能通过 HTTP 设置自己的回应，重连时随消息同步其他成员的变化。 */
export function useReactToMessage(chatId: string, memberId: string) {
  const client = useQueryClient();
  return useMutation({
    mutationFn: ({ id, body }: { id: string; body: ReactionBody }) =>
      api("POST /api/messages/:id/reaction", { params: { id }, body }),
    onSuccess: (_, { id, body }) =>
      client.setQueryData(
        chatQueries.messages(chatId).queryKey,
        (data) => data && updateMessage(data, id, (m) => withReaction(m, { ...body, memberId })),
      ),
  });
}

/** 按服务端时间在下一条到期时刷新，定期同步其他设备的改期和取消。 */
export function reminderQuery(memberId: string) {
  return queryOptions({
    queryKey: ["reminders", memberId] as const,
    queryFn: () => api("GET /api/reminders"),
    gcTime: 0,
    staleTime: 0,
    refetchInterval: (query) => {
      const data = query.state.data;
      const next = data?.items.find((item) => item.dueAt > data.now);
      return next && data ? Math.min(60000, Math.max(100, next.dueAt - data.now)) : 60000;
    },
  });
}

/** 改期和确认后立即同步当前成员的提示和列表。 */
export function useChangeReminder(memberId: string) {
  const client = useQueryClient();
  return useMutation({
    mutationFn: ({ id, dueAt }: { id: string; dueAt?: number }) =>
      dueAt === undefined
        ? api("DELETE /api/reminders/:id", { params: { id } })
        : api("PUT /api/reminders/:id", { params: { id }, body: { dueAt } }),
    onSuccess: () => client.invalidateQueries({ queryKey: reminderQuery(memberId).queryKey }),
  });
}

/** 即使实时连接暂时断开，操作成功后也刷新本地的置顶列表。 */
export function useSetPin(id: string) {
  const client = useQueryClient();
  return useMutation({
    mutationFn: (body: SetPinBody) => api("POST /api/chats/:id/pins", { params: { id }, body }),
    onSuccess: () => client.invalidateQueries({ queryKey: chatQueries.pins(id).queryKey }),
  });
}
