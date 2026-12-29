/**
 * 网页和 server 之间那一条 `/ws` 连接：全站只有一条，登录后由外框（`pages/shell.tsx`）用 `useLiveConnection` 建立，
 * 登出或离开时关掉。首次访问流程接入模型时还没有外框，那一页自己建立。
 * 这里把三样东西接在一起：会自己重连的连接（`socket.ts`）、事件怎么改请求缓存（`events.ts`）、TanStack Query 的缓存。
 *
 * 要改缓存的事件在 `events.ts` 的 `applyEvent` 里加；不进缓存、只在某个组件里用的用 `subscribeLive` 订阅。
 *
 * 对话里的事件有两处特别处理：
 * - 流式输出的 `part.delta` 攒到下一帧，合并后一起改缓存，一次回复几百条增量时页面每帧最多重画一次。
 *   其他事件到来时先把攒着的增量用掉，保证先后顺序。
 * - 一个对话的消息正在取的时候，取回来的数据会整份盖掉这期间事件对缓存的改动。所以这期间的事件另记一份，
 *   取完后再用一遍：`message`、`part`、`run` 重复用一次结果不变。增量只在翻更早的一页时重放（那时最新一页
 *   是本地数据，增量一条不差）；整份重取时取回来的内容可能已经含有这些增量，不重放，这一段写完时的 `part` 会补全它。
 */
import type { ClientMessage, ServerEvent } from "@minibot/protocol/api";
import { type QueryClient, useQueryClient } from "@tanstack/react-query";
import { useEffect, useSyncExternalStore } from "react";
import { docNotices } from "./docs.ts";
import {
  applyEvent,
  applyMessageEvent,
  chatOfEvent,
  parseEvent,
  refreshAfterConnect,
} from "./events.ts";
import { accountQueries } from "#lib/account/queries.ts";
import { botQueries } from "#lib/bots/queries.ts";
import { watchSessionChanges } from "#lib/account/session-notice.ts";
import { chatQueries } from "#lib/chats/queries.ts";
import { clearDeviceQueries, deviceQueries, type DeviceConnection } from "#lib/devices/queries.ts";
import { mergeDeltas } from "#lib/chats/messages.ts";
import { connectSocket, type SocketStatus } from "./socket.ts";

/**
 * 订阅连接上发生的事。两个回调都在事件已经改完缓存之后调用。同一帧里连续的 `part.delta` 合并成一条再给 `onEvent`。
 */
export type LiveListener = {
  onEvent?: (event: ServerEvent) => void;
  /** 连接断了或没连上。断线期间的事件收不到了，等着某个事件的组件要自己处理（例如接入模型的弹窗）。 */
  onDown?: () => void;
};

let socket: ReturnType<typeof connectSocket> | undefined;
let status: SocketStatus = "connecting";
let deviceConnection: DeviceConnection | undefined;
let deviceGeneration = 0;
const listeners = new Set<LiveListener>();
const statusListeners = new Set<() => void>();

function setStatus(next: SocketStatus) {
  status = next;
  for (const listener of statusListeners) listener();
}

function setDeviceConnection(next: DeviceConnection | undefined) {
  deviceConnection = next;
  for (const listener of statusListeners) listener();
}

type Delta = Extract<ServerEvent, { type: "part.delta" }>;

/** 把事件改进缓存并通知订阅者，同时处理「消息正在取」的那段时间。返回 `flush` 和 `stop`。 */
export function eventSink(client: QueryClient, memberId: string | undefined) {
  const documents = docNotices(client);
  const listKey = chatQueries.list().queryKey;
  const members = accountQueries.members().queryKey;
  const bots = botQueries.list().queryKey;
  const refresh = new Set<string>();
  // 未打开的对话要等下次进入才补读。期间收到的局部更新不能让缓存重新变成最新。
  const stale = new Set<string>();
  let stopped = false;
  const current = () => {
    if (stopped) return false;
    if (!memberId) return true;
    const session = client.getQueryData(accountQueries.session().queryKey);
    return session?.state === "signedIn" && session.member.id === memberId;
  };
  let deltas: Delta[] = [];
  let frame: number | undefined;
  // 对话 id → 它的消息正在取时收到的事件，`replayDeltas` 是这次取的是不是更早的一页。
  const held = new Map<string, { events: ServerEvent[]; replayDeltas: boolean }>();

  // 同一任务的终态不能退回执行中，未完整保存的标记也不能被更早的失败通知抹掉。重试会换任务编号。
  function outdatedRun(event: ServerEvent) {
    if (event.type !== "run" || event.run.resultUnsaved) return false;
    const data = client.getQueryData(chatQueries.messages(event.chatId).queryKey);
    return data?.pages.some((page) =>
      page.messages.some(
        ({ id, run }) =>
          id === event.messageId &&
          run?.id === event.run.id &&
          (run.resultUnsaved || (run.endedAt !== undefined && event.run.endedAt === undefined)),
      ),
    );
  }

  const apply = (event: ServerEvent) => {
    if (!current() || outdatedRun(event)) return;
    if (event.type === "changed" && (event.resource === "members" || event.resource === "bots")) {
      const query = client
        .getQueryCache()
        .find({ queryKey: event.resource === "members" ? members : bots });
      if (query?.state.fetchStatus === "fetching" && !query.state.data)
        refresh.add(query.queryHash);
    }
    // 拉取列表时到达的消息和已读更新会被旧快照覆盖。首次请求时改名单也不会触发自动重取。
    if (
      event.type === "message" ||
      event.type === "read" ||
      event.type === "run" ||
      (event.type === "changed" && event.resource === "chats")
    ) {
      const list = client.getQueryCache().find({ queryKey: listKey });
      if (
        list?.state.fetchStatus === "fetching" &&
        (!list.state.data || event.type === "message" || event.type === "read")
      )
        refresh.add(list.queryHash);
    }
    const chatId = chatOfEvent(event);
    if (chatId) {
      const key = chatQueries.messages(chatId).queryKey;
      const state = client.getQueryState(key);
      if (state?.fetchStatus === "fetching") {
        const replayDeltas = Boolean(state.fetchMeta?.fetchMore);
        const entry = held.get(chatId) ?? { events: [], replayDeltas };
        // 翻页取回的回复可能已经是新任务，不能把上一次的失败提示重放到新正文里。
        if (event.type === "run" && event.retry)
          entry.events = entry.events.filter(
            (prior) =>
              (prior.type !== "part" && prior.type !== "part.delta") ||
              prior.messageId !== event.messageId,
          );
        if (event.type !== "part.delta" || entry.replayDeltas) entry.events.push(event);
        held.set(chatId, entry);
      }
    }
    if (event.type === "doc.changed") documents.receive(event);
    else {
      if (event.type === "device.request" && memberId)
        void client.cancelQueries({ queryKey: deviceQueries.requests(memberId).queryKey });
      if (event.type === "changed" && event.resource === "devices")
        void client.cancelQueries({ queryKey: deviceQueries.all() });
      applyEvent(client, event, memberId);
    }
    for (const listener of listeners) listener.onEvent?.(event);
  };

  const flush = () => {
    if (frame !== undefined) cancelAnimationFrame(frame);
    frame = undefined;
    const batch = mergeDeltas(deltas);
    deltas = [];
    for (const event of batch) apply(event);
  };

  const unsubscribe = client.getQueryCache().subscribe((e) => {
    const { queryHash, queryKey } = e.query;
    const messages = queryKey[0] === chatQueries.allMessages()[0];
    if (e.type === "removed") {
      refresh.delete(queryHash);
      stale.delete(queryHash);
      if (messages) {
        const chatId = String(queryKey[1]);
        held.delete(chatId);
        client.removeQueries({ queryKey: chatQueries.syncFailed(chatId).queryKey });
      }
      return;
    }
    if (e.type !== "updated") return;
    const type = e.action.type;
    if (messages && type === "invalidate") stale.add(queryHash);
    // 最后一个读者离开会取消请求并恢复缓存。恢复的内容可能已经被局部事件改过，仍需补读。
    if (messages && type === "setState" && e.query.state.fetchStatus === "idle") {
      held.delete(String(queryKey[1]));
      if (stale.has(queryHash)) e.query.invalidate();
    }
    if (type !== "success" && type !== "error") return;
    // setQueryData 也派发 success，只有真正的请求结束才可以清掉暂存的事件。
    if (type === "success" && e.action.manual) {
      if (stale.has(queryHash) && !e.query.isActive()) e.query.invalidate();
      return;
    }
    const shouldRefresh = refresh.delete(queryHash);
    const chatId = String(queryKey[1]);
    const entry = messages && held.get(chatId);
    if (entry) held.delete(chatId);
    // 首屏失败有独立的错误页，翻页成功也不能证明最新消息已补齐。
    const full =
      messages && e.query.state.data !== undefined && !e.query.state.fetchMeta?.fetchMore;
    if (full && type === "success") stale.delete(queryHash);
    if (!entry && !shouldRefresh && !full) return;
    // 在缓存的通知里不直接改缓存，等这一轮通知结束。
    queueMicrotask(() => {
      if (!current() || client.getQueryCache().get(queryHash) !== e.query) return;
      if (full) {
        const key = chatQueries.syncFailed(chatId).queryKey;
        if (type === "error" || client.getQueryData(key))
          client.setQueryData(key, type === "error");
      }
      if (type === "error") return;
      if (entry) {
        let recheckBots = false;
        for (const event of entry.events) {
          if (outdatedRun(event)) recheckBots = true;
          else applyMessageEvent(client, event);
        }
        // 旧进度到达时还改过侧栏的执行状态。一个 Bot 可能有多个任务，以重新读取的列表为准。
        if (recheckBots)
          void client.invalidateQueries({ queryKey: bots }, { cancelRefetch: false });
      }
      if (shouldRefresh) void client.invalidateQueries({ queryKey }, { cancelRefetch: false });
    });
  });

  return {
    connected() {
      if (!current()) return;
      // 这次补读会取代上次请求。旧连接的增量先写入当前缓存，旧状态不能再覆盖新快照。
      flush();
      held.clear();
      // 首次请求开始于握手之前时，期间缺的消息和进退群事件只能靠再取一次补齐。
      for (const query of client.getQueryCache().findAll({ fetchStatus: "fetching" })) {
        const key = query.queryKey[0];
        if (
          !query.state.dataUpdatedAt &&
          (key === listKey[0] ||
            key === chatQueries.allMessages()[0] ||
            key === members[0] ||
            key === bots[0])
        )
          refresh.add(query.queryHash);
      }
      refreshAfterConnect(client);
    },
    receive(event: ServerEvent) {
      if (event.type === "part.delta") {
        deltas.push(event);
        frame ??= requestAnimationFrame(flush);
        return;
      }
      flush();
      apply(event);
    },
    stop() {
      flush();
      stopped = true;
      documents.stop();
      unsubscribe();
    },
  };
}

/**
 * 建立 `/ws` 连接并保持到返回的函数被调用。每次连上（含重连）把已有的数据重新取一遍；
 * 每次断开或没连上时重新取登录状态：登录失效时握手会被拒绝，这样能回到登录页，而不是一直重连。
 * @returns 关掉连接的函数
 */
function startLive(client: QueryClient, memberId: string | undefined): () => void {
  const scheme = location.protocol === "https:" ? "wss" : "ws";
  const sink = eventSink(client, memberId);
  let controller: AbortController | undefined;
  let retry: ReturnType<typeof setTimeout> | undefined;
  const session = accountQueries.session();

  const clearDevices = () => {
    clearTimeout(retry);
    controller?.abort();
    controller = undefined;
    clearDeviceQueries(client);
    setDeviceConnection(undefined);
  };
  const verifyMember = (id: string, signal: AbortSignal) =>
    void client.fetchQuery({ ...session, staleTime: 0 }).then(
      (data) => {
        if (!signal.aborted && data.state === "signedIn" && data.member.id === id)
          setDeviceConnection({ memberId: id, generation: ++deviceGeneration, signal });
      },
      () => {
        if (!signal.aborted) retry = setTimeout(() => verifyMember(id, signal), 5000);
      },
    );
  const current = connectSocket({
    url: `${scheme}://${location.host}/ws`,
    onOpen: () => {
      if (memberId) void client.cancelQueries({ queryKey: session.queryKey });
      sink.connected();
      if (memberId) {
        controller = new AbortController();
        verifyMember(memberId, controller.signal);
      }
    },
    onDown: () => {
      clearDevices();
      void client.invalidateQueries({ queryKey: session.queryKey });
      for (const listener of listeners) listener.onDown?.();
    },
    onMessage: (data) => {
      const event = parseEvent(data);
      if (event) sink.receive(event);
    },
    onStatus: setStatus,
  });
  socket = current;
  const stopWatchingAccount = watchSessionChanges(() => {
    clearDevices();
    void client.cancelQueries({ queryKey: session.queryKey });
    if (memberId && status === "open") {
      controller = new AbortController();
      verifyMember(memberId, controller.signal);
    } else {
      void client.invalidateQueries({ queryKey: session.queryKey });
    }
  });
  const stopWatchingSession = client.getQueryCache().subscribe((event) => {
    if (event.type !== "updated" || event.query.queryKey[0] !== session.queryKey[0] || !controller)
      return;
    const account = client.getQueryData(session.queryKey);
    if (account?.state !== "signedIn" || account.member.id !== memberId) clearDevices();
  });
  return () => {
    current.close();
    stopWatchingSession();
    stopWatchingAccount();
    clearDevices();
    sink.stop();
    if (socket === current) socket = undefined;
    setStatus("connecting");
  };
}

/** 保持一条 `/ws` 连接。传入登录成员时，连上后核对当前账号再开放私有设备数据。 */
export function useLiveConnection(memberId?: string): void {
  const client = useQueryClient();
  useEffect(() => startLive(client, memberId), [client, memberId]);
}

/**
 * 订阅事件和断线。
 * @returns 取消订阅的函数
 */
export function subscribeLive(listener: LiveListener): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

/**
 * 经 `/ws` 给 server 发一条消息。
 * @returns 连接没开着时不发送，返回 `false`
 */
export function sendToServer(message: ClientMessage): boolean {
  return socket?.send(JSON.stringify(message)) ?? false;
}

const subscribeStatus = (listener: () => void) => {
  statusListeners.add(listener);
  return () => statusListeners.delete(listener);
};

/** 连接现在的状态，变化时重新渲染。`reconnecting` 时页面上的数据可能不是最新的。 */
export function useLiveStatus(): SocketStatus {
  return useSyncExternalStore(subscribeStatus, () => status);
}

/** 账号核对完成后才给设备页和审批卡片开放私有数据。连接断开时立即失效。 */
export function useDeviceConnection(): DeviceConnection | undefined {
  return useSyncExternalStore(subscribeStatus, () => deviceConnection);
}
