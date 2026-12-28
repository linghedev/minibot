/**
 * 对话页（Bot 页的「对话」标签和群聊页）共用的取数据：一个对话的消息（分页）、排对话要查的名字，
 * 以及交给 view 的操作：发送、填凭证、上传附件。
 * 消息缓存由 `/ws` 的事件保持最新（`lib/live/events.ts`），这里只把它摊平成一串交给 view。看着这个对话时标记已读（D3）也挂在这里。
 */
import { useCreateBlocker } from "#lib/blockers/queries.ts";
import type { TaskDeviceTarget } from "@minibot/protocol/api";
import { useCreateChatTaskTodos } from "#lib/chatTaskTodos/queries.ts";
import { saveAnswer } from "#lib/docs/queries.ts";
import { useQueryClient, useInfiniteQuery, useQuery } from "@tanstack/react-query";
import { useCallback, useMemo, useState } from "react";
import type { OlderMessages } from "#components/chat/chat-pane.tsx";
import type { MentionCandidate } from "#components/chat/composer.tsx";
import type { ConversationDirectory } from "#components/chat/conversation.tsx";
import { accountQueries } from "#lib/account/queries.ts";
import { botMentionCandidate, workspaceStatus } from "#lib/bots/workspace.ts";
import { botQueries } from "#lib/bots/queries.ts";
import { unavailableModels } from "#lib/chats/availability.ts";
import { flattenMessages } from "#lib/chats/messages.ts";
import { useComparison, chatQueries, useRetryMessage, useSendMessage } from "#lib/chats/queries.ts";
import { useReportSeen } from "#lib/chats/queries.ts";
import { useScheduledMessages } from "#lib/chats/queries.ts";
import { useReviseMessage } from "#lib/chats/queries.ts";
import { useForwardMessage } from "#lib/chats/queries.ts";
import { useReactToMessage } from "#lib/chats/queries.ts";
import { useSetPin } from "#lib/chats/queries.ts";
import { useMarkReadWhenSeen } from "#lib/chats/use-read-tracking.ts";
import { connectionQueries, useFillSecret } from "#lib/connections/queries.ts";
import { deviceQueries } from "#lib/devices/queries.ts";
import { deviceChoices } from "#lib/devices/targets.ts";
import { ApiFailure, errorText } from "#lib/errors.ts";
import { uploadFile } from "#lib/files/queries.ts";
import { useDeviceConnection } from "#lib/live/live.ts";
import { settingsQueries } from "#lib/settings/queries.ts";
import { onlinePi } from "#lib/skills/skills.ts";
import { skillQueries, useDecideDraft } from "#lib/skills/queries.ts";
import { machineQueries } from "#lib/machines/queries.ts";

/**
 * 一个对话要显示的全部东西。
 * @returns `messages` 是已经取到的消息，从早到晚；`loading`、`error` 是第一页和成员列表的状态，两样都有了才能排对话
 *   （否则成员的名字会先显示成「已离开的成员」）；`onSend`、`onFillSecret` 是稳定的函数，失败时抛 `ApiFailure`；
 *   `upload` 交给输入框上传附件
 */
export function useConversation(chatId: string) {
  const query = useInfiniteQuery(chatQueries.messages(chatId));
  const members = useQuery(accountQueries.members());
  const bots = useQuery(botQueries.list());
  const machines = useQuery(machineQueries.list());
  const skills = useQuery(skillQueries.list());
  const settings = useQuery(settingsQueries.settings());
  const providers = useQuery(settingsQueries.providers());
  const session = useQuery(accountQueries.session());
  const meId = session.data?.state === "signedIn" ? session.data.member.id : "";
  const client = useQueryClient();
  const [comparing, setComparing] = useState("");
  const {
    round,
    error: compareError,
    reload,
    change,
  } = useComparison(chatId, meId, comparing === chatId);
  const receipts = useQuery(chatQueries.receipts(chatId, meId));
  const { mutate: reportSeen } = useReportSeen(chatId);
  const connection = useDeviceConnection();
  const connected = !!meId && connection?.memberId === meId;
  const devices = useQuery({
    ...deviceQueries.list(connected ? meId : ""),
    enabled: connected,
    select: deviceChoices,
  });
  const scheduled = useScheduledMessages(chatId, meId);
  const chats = useQuery(chatQueries.list());
  const { mutateAsync: onForward } = useForwardMessage();
  const { mutateAsync: createChatTaskTodos } = useCreateChatTaskTodos();
  const send = useSendMessage(chatId);
  const { mutateAsync: onBlock } = useCreateBlocker();
  const { mutateAsync: onRevise } = useReviseMessage();
  const { mutateAsync: onReact } = useReactToMessage(chatId, meId);
  const { data: pins, error: pinError, refetch: reloadPins } = useQuery(chatQueries.pins(chatId));
  const { mutateAsync: setPin } = useSetPin(chatId);
  const { mutateAsync: onRetry } = useRetryMessage(chatId);
  const fill = useFillSecret();
  const { mutateAsync: sendBody } = send;
  const { refetch: refetchBots } = bots;
  const { refetch: refetchDevices } = devices;
  const refreshWorkspace = useCallback(() => refetchBots({ throwOnError: true }), [refetchBots]);
  const onSend = useCallback(
    async (
      text: string,
      attachments: string[],
      replyTo: string | undefined,
      clientMessageId: string,
      deviceTargets?: TaskDeviceTarget[],
    ) => {
      try {
        return await sendBody({
          text,
          ...(replyTo && { replyTo }),
          ...(attachments.length > 0 && { attachments }),
          ...(deviceTargets && { deviceTargets }),
          clientMessageId,
        });
      } catch (error) {
        // 点发送到请求到达期间，工作环境可能刚断线。重新读取 Bot 状态，草稿由输入框保留。
        if (error instanceof ApiFailure && error.status === 409) {
          void refetchBots();
          if (deviceTargets?.length && connection && !connection.signal.aborted)
            void refetchDevices();
        }
        throw error;
      }
    },
    [refetchBots, sendBody, connection, refetchDevices],
  );

  const messages = useMemo(() => flattenMessages(query.data), [query.data]);
  // 不再需要的凭证卡片要说明连接还在不在：对话里有这种卡片时才取连接列表。
  const hasVoidSecret = useMemo(
    () => messages.some((m) => m.parts.some((p) => p.kind === "secret" && p.state === "void")),
    [messages],
  );
  const connections = useQuery({ ...connectionQueries.list(), enabled: hasVoidSecret });

  const [selected, setSelected] = useState("");
  const draftId =
    selected &&
    messages.some((m) =>
      m.parts.some(
        (p) => p.kind === "tool" && p.draft?.id === selected && p.draft.memberId === meId,
      ),
    )
      ? selected
      : "";
  const {
    data: draft,
    error: draftError,
    refetch: refetchDraft,
  } = useQuery(skillQueries.draft(draftId, meId));
  const { mutateAsync: decideDraft } = useDecideDraft(meId);
  const dir = useMemo<ConversationDirectory>(() => {
    return {
      meId,
      comparison: {
        round,
        error: compareError,
        reload,
        change,
        chatId,
        open: comparing === chatId,
        setOpen: (open) => setComparing(open ? chatId : ""),
        save: (question, name, text) => saveAnswer(client, question, name, text),
      },
      receipts: receipts.data,
      reportSeen,
      scheduled,
      pins: {
        items: pins,
        ids: new Set(pins?.map((pin) => pin.id)),
        set: setPin,
        error: pinError ? errorText(pinError) : undefined,
        retry: () => void reloadPins(),
      },
      createChatTaskTodos,
      drafts: {
        id: draftId,
        open: setSelected,
        data: draft,
        error: draftError ? errorText(draftError) : undefined,
        retry: () => void refetchDraft(),
        decide: decideDraft,
      },
      devices: connected
        ? {
            data: devices.error ? undefined : devices.data,
            error: devices.error ? errorText(devices.error) : undefined,
            onRetry: () => void refetchDevices(),
          }
        : { data: undefined, error: "连接恢复后才能选择设备。" },
      onBlock,
      onRevise,
      forwarding: {
        chats: chats.data,
        error: chats.error ? errorText(chats.error) : undefined,
        retry: chats.refetch,
        send: onForward,
      },
      onReact,
      onRetry,
      refreshWorkspace,
      providers: providers.data ?? [],
      defaultModel: settings.data?.defaultModel,
      skills: skills.data,
      pi: onlinePi(machines.data),
      bots: new Map(bots.data?.map((b) => [b.id, b])),
      members: new Map(members.data?.map((m) => [m.id, m])),
      offline: new Set(
        bots.data?.filter((bot) => workspaceStatus(bot) !== "ready").map((bot) => bot.id),
      ),
      unavailable:
        settings.data && providers.data
          ? unavailableModels(bots.data ?? [], providers.data, settings.data.defaultModel)
          : new Set<string>(),
      connections: connections.data && new Set(connections.data.map((c) => c.id)),
    };
  }, [
    round,
    compareError,
    reload,
    change,
    comparing,
    client,
    chatId,
    meId,
    receipts.data,
    reportSeen,
    scheduled,
    pins,
    setPin,
    pinError,
    reloadPins,
    createChatTaskTodos,
    draftId,
    draft,
    draftError,
    refetchDraft,
    chats.data,
    chats.error,
    chats.refetch,
    onForward,
    decideDraft,
    connected,
    devices.data,
    devices.error,
    refetchDevices,
    onBlock,
    onRevise,
    onReact,
    onRetry,
    refreshWorkspace,
    bots.data,
    members.data,
    skills.data,
    machines.data,
    connections.data,
    providers.data,
    settings.data,
  ]);

  const candidates = useMemo<MentionCandidate[]>(
    () =>
      (bots.data ?? []).map((b) =>
        botMentionCandidate(
          b,
          machines.data?.find((m) => m.id === b.machineId),
        ),
      ),
    [bots.data, machines.data],
  );

  const unread = useMarkReadWhenSeen(chatId, messages);
  const [archive, setArchive] = useState<{ chatId: string; before: string }>();
  const history = useQuery(
    chatQueries.resources(chatId, archive?.chatId === chatId ? archive.before : ""),
  );
  const older: OlderMessages = {
    history: {
      open: (show) =>
        setArchive(
          show && query.hasNextPage && messages[0] ? { chatId, before: messages[0].id } : undefined,
        ),
      items: history.data ?? [],
      loading: history.isFetching,
      error: history.error ? errorText(history.error) : undefined,
      retry: () => void history.refetch(),
    },
    hasMore: query.hasNextPage,
    loading: query.isFetchingNextPage,
    error: query.isFetchNextPageError ? errorText(query.error) : undefined,
    onLoad: () => void query.fetchNextPage({ cancelRefetch: false }),
  };
  const failed = [query, members].find((q) => q.isError && !q.data);
  return {
    loading: !query.data || !members.data,
    error: failed ? errorText(failed.error) : undefined,
    retry: () => {
      if (query.isError) void query.refetch();
      if (members.isError) void members.refetch();
    },
    messages,
    older,
    unread,
    dir,
    candidates,
    onSend,
    onFillSecret: fill.mutateAsync,
    upload: uploadFile,
  };
}
