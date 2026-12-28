/**
 * 对话页（Bot 页的「对话」标签和群聊页）共用的取数据：一个对话的消息（分页）、排对话要查的名字，
 * 以及交给 view 的操作：发送、填凭证、上传附件。
 * 消息缓存由 `/ws` 的事件保持最新（`lib/live/events.ts`），这里只把它摊平成一串交给 view。看着这个对话时标记已读（D3）也挂在这里。
 */
import type { AppTarget, TaskDeviceTarget } from "@minibot/protocol/api";
import { useInfiniteQuery, useQuery } from "@tanstack/react-query";
import { lazy, useCallback, useMemo, useState } from "react";
import type { OlderMessages } from "#components/chat/chat-pane.tsx";
import type { MentionCandidate } from "#components/chat/composer.tsx";
import type { ConversationDirectory } from "#components/chat/conversation.tsx";
import { AppPreview } from "./app-preview.tsx";
import { appQueries } from "#lib/apps/queries.ts";
import { accountQueries } from "#lib/account/queries.ts";
import { botMentionCandidate, workspaceStatus } from "#lib/bots/workspace.ts";
import { botQueries } from "#lib/bots/queries.ts";
import { unavailableModels } from "#lib/chats/availability.ts";
import { flattenMessages } from "#lib/chats/messages.ts";
import { chatQueries, useRetryMessage, useSendMessage } from "#lib/chats/queries.ts";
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

const WorkspaceDocument = lazy(async () => ({
  default: (await import("./doc.tsx")).WorkspaceDocument,
}));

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
  const connection = useDeviceConnection();
  const connected = !!meId && connection?.memberId === meId;
  const devices = useQuery({
    ...deviceQueries.list(connected ? meId : ""),
    enabled: connected,
    select: deviceChoices,
  });
  const send = useSendMessage(chatId);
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
      appTarget?: AppTarget,
    ) => {
      try {
        return await sendBody({
          text,
          ...(replyTo && { replyTo }),
          ...(attachments.length > 0 && { attachments }),
          ...(deviceTargets && { deviceTargets }),
          clientMessageId,
          ...(appTarget && { appTarget }),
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
  const hasApps = useMemo(
    () =>
      messages.some((message) =>
        message.parts.some(
          (part) =>
            part.kind === "app" ||
            (part.kind === "text" && part.appTarget && part.appTarget !== "new"),
        ),
      ),
    [messages],
  );
  const {
    data: overview,
    error: appError,
    refetch: refetchApps,
  } = useQuery({ ...appQueries.list(), enabled: hasApps });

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
      Document: WorkspaceDocument,
      apps: {
        Frame: AppPreview,
        items:
          overview && !appError ? new Map(overview.apps.map((app) => [app.id, app])) : undefined,
        error: appError ? errorText(appError) : undefined,
        retry: () => void refetchApps(),
      },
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
    meId,
    overview,
    appError,
    refetchApps,
    draftId,
    draft,
    draftError,
    refetchDraft,
    decideDraft,
    connected,
    devices.data,
    devices.error,
    refetchDevices,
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

  useMarkReadWhenSeen(chatId, messages);
  const older: OlderMessages = {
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
    dir,
    candidates,
    onSend,
    onFillSecret: fill.mutateAsync,
    upload: uploadFile,
  };
}
