/**
 * 外框挂着的时候做两件事（D3）：标签页标题前面写未读对话的条数（页面名由外框给，Bot 页是 Bot 的名称）；网页不在前台时，按 `/ws` 上的事件弹系统通知（PRD C-14）。
 * 写什么、要不要合并由 `notify.ts` 的纯函数决定，这里只接浏览器：`Notification`、`localStorage`、Web Locks、焦点和可见性。
 *
 * 什么时候弹：
 * - 只在自己参与的群聊中，其他成员点名或引用自己时提醒。
 * - `run` 事件里参与的对话任务结束（完成、失败、已停止），不论谁触发的；
 * - Bot 名义的、带触发标记、没有任务的消息：例行任务这次没能执行（没有机器、机器离线、没有模型），也是一次结果；
 * - `part` 事件里出现一张 `waiting` 的凭证卡片。
 * 回复的内容先从消息缓存里找，这个对话没取过时向 server 取最新的一页。
 *
 * 「不在前台」是这个浏览器里没有任何一个 minibot 标签页既可见又有焦点。各个标签页把自己在前台的时刻写进 `localStorage`，
 * 弹之前看一眼；几个标签页同时收到同一条事件时，用 Web Locks 排队，已经通知过的标记存在 `localStorage` 里，只弹一次。
 */
import type { Chat, Member, Message, ServerEvent } from "@minibot/protocol/api";
import {
  isCancelledError,
  type QueryClient,
  useQuery,
  useQueryClient,
} from "@tanstack/react-query";
import { useEffect, useRef } from "react";
import { useNavigate } from "react-router";
import { api } from "#lib/api.ts";
import { ApiFailure } from "#lib/errors.ts";
import { accountQueries } from "#lib/account/queries.ts";
import { participates } from "#lib/chats/groups.ts";
import { botQueries } from "#lib/bots/queries.ts";
import { subscribeLive } from "#lib/live/live.ts";
import { flattenMessages, type MessagePages } from "#lib/chats/messages.ts";
import { notificationsOn, setNotifyMember } from "./prefs.ts";
import {
  type Burst,
  memberNotice,
  NO_BURST,
  type NotifyContent,
  planNotice,
  rememberNotified,
  runNotice,
  secretNotice,
  unreadTitle,
} from "./notify.ts";
import { usePaths } from "#lib/paths.ts";
import { chatQueries } from "#lib/chats/queries.ts";

const BASE_TITLE = "minibot";
const FOREGROUND_KEY = "minibot.foreground";
const NOTIFIED_KEY = "minibot.notified";
const BURST_KEY = "minibot.notify-burst";
// 在前台的标签页每隔这么久写一次时刻；超过 `FOREGROUND_STALE` 没写的算已经不在前台（标签页被关掉、崩了）。
const FOREGROUND_BEAT = 5000;
const FOREGROUND_STALE = 12_000;
// 没取过的对话向 server 取最新的这么多条，找回复和例行任务的指令。
const FETCH_LIMIT = 30;

function readJson<T>(key: string, fallback: T): T {
  try {
    const raw = localStorage.getItem(key);
    return raw === null ? fallback : (JSON.parse(raw) as T);
  } catch {
    // 读不到或内容坏了，按没有记录算。
    return fallback;
  }
}

function writeJson(key: string, value: unknown) {
  try {
    localStorage.setItem(key, JSON.stringify(value));
  } catch {
    // 写不进浏览器存储时，最多是几个标签页各弹一次，`tag` 相同，系统只留一条。
  }
}

const inForeground = () => document.visibilityState === "visible" && document.hasFocus();

// 这个标签页的标识，只用来区分 `FOREGROUND_KEY` 是不是自己写的。
const TAB_ID = Math.random().toString(36).slice(2);
type Foreground = { tab: string; at: number };

function someTabInForeground(): boolean {
  if (inForeground()) return true;
  const last = readJson<Foreground | null>(FOREGROUND_KEY, null);
  return last !== null && Date.now() - last.at < FOREGROUND_STALE;
}

// 几个标签页之间排队：没有 Web Locks 时直接执行。
async function exclusive(work: () => Promise<void>) {
  const locks = (navigator as Navigator & { locks?: LockManager }).locks;
  if (!locks) return work();
  await locks.request("minibot-notify", work);
}

async function findMessage(
  client: QueryClient,
  chatId: string,
  messageId: string,
): Promise<{ message?: Message | undefined; around: Message[] }> {
  const cached = flattenMessages(
    client.getQueryData<MessagePages>(chatQueries.messages(chatId).queryKey),
  );
  let message = cached.find((m) => m.id === messageId);
  if (message) return { message, around: cached };
  const page = await api("GET /api/chats/:id/messages", {
    params: { id: chatId },
    query: { limit: FETCH_LIMIT },
  });
  message = page.messages.find((m) => m.id === messageId);
  return { message, around: page.messages };
}

// 进退群、发消息可能紧挨着送达。前一次加载被取消时等待接替它的名单，换账号则直接退出。
async function currentChat(client: QueryClient, chatId: string, memberId: string) {
  const list = chatQueries.list();
  while (true) {
    const session = client.getQueryData(accountQueries.session().queryKey);
    if (session?.state !== "signedIn" || session.member.id !== memberId) return;
    const state = client.getQueryState(list.queryKey);
    if (state?.data && state.fetchStatus === "idle" && !state.isInvalidated) {
      const chat = state.data.find((item) => item.id === chatId);
      return chat && participates(chat, memberId) ? chat : undefined;
    }
    try {
      await client.fetchQuery({ ...list, staleTime: 0 });
    } catch (error) {
      if (
        !isCancelledError(error) ||
        client.getQueryState(list.queryKey)?.fetchStatus !== "fetching"
      )
        throw error;
    }
  }
}

/** 按当前登录账号和最新群名单决定是否通知，必要时等加载完成或补取消息。 */
export async function contentFor(
  client: QueryClient,
  event: ServerEvent,
  memberId: string,
): Promise<NotifyContent | undefined> {
  if (
    event.type !== "run" &&
    event.type !== "message" &&
    !(event.type === "part" && event.part.kind === "secret" && event.part.state === "waiting")
  )
    return;
  if (event.type === "run" && (event.run.status === "running" || event.run.status === "lost"))
    return;
  if (event.type === "message" && event.message.run) return;
  const chatId = event.type === "message" ? event.message.chatId : event.chatId;
  const current = await currentChat(client, chatId, memberId);
  if (!current) return;
  const bots = client.getQueryData<{ id: string; name: string }[]>(botQueries.list().queryKey);
  const botName = (id: string) => bots?.find((b) => b.id === id)?.name ?? "Bot";
  const forReply = (chat: Chat, reply: Message, around: readonly Message[]) => {
    const trigger =
      reply.fireId === undefined
        ? undefined
        : around.find((m) => m.fireId === reply.fireId && m.author.kind === "routine");
    return runNotice({
      botName: botName(reply.author.id),
      ...(trigger?.author.kind === "routine" && { routineName: trigger.author.name }),
      ...(trigger?.author.kind === "routine" &&
        trigger.author.botId !== reply.author.id && {
          routineOwner: botName(trigger.author.botId),
        }),
      ...(chat.kind === "group" && { chatName: chat.name }),
      reply,
    });
  };

  if (event.type === "run") {
    let found: Awaited<ReturnType<typeof findMessage>> | undefined;
    try {
      found = await findMessage(client, event.chatId, event.messageId);
    } catch (error) {
      // 断网或服务暂时不可用时仍可用已收到的任务状态。账号失效、群被删等明确拒绝不通知。
      if (!(error instanceof ApiFailure)) throw error;
      if (error.status !== 0 && error.status < 500) return;
    }
    const latest = await currentChat(client, chatId, memberId);
    if (!latest) return;
    if (found?.message?.run?.id === event.run.id)
      return forReply(latest, { ...found.message, run: event.run }, found.around);
    // 长任务的回复可能已不在最新一页，或原位置已属于重试任务，不能拿另一次的正文作摘要。
    return runNotice({
      botName: botName(event.botId),
      ...(latest.kind === "group" && { chatName: latest.name }),
      reply: { id: event.messageId, chatId, run: event.run, parts: [] },
    });
  }
  if (event.type === "message") {
    const m = event.message;
    if (m.author.kind === "member") {
      const members = client.getQueryData(accountQueries.members().queryKey);
      return memberNotice(
        current,
        m,
        memberId,
        members?.find((person) => person.id === m.author.id)?.name ?? "团队成员",
      );
    }
    if (m.author.kind !== "bot" || m.run || m.fireId === undefined) return undefined;
    const { around } = await findMessage(client, m.chatId, m.id);
    return forReply(current, m, around);
  }
  if (event.type === "part" && event.part.kind === "secret" && event.part.state === "waiting") {
    const { message } = await findMessage(client, event.chatId, event.messageId);
    const botId = message?.author.id ?? (current.kind === "bot" ? current.botId : undefined);
    return secretNotice({
      botName: botId ? botName(botId) : "Bot",
      chatId: event.chatId,
      messageId: event.messageId,
      part: event.part,
    });
  }
  return undefined;
}

/**
 * 外框里调用一次。
 * @param me 当前成员：通知的开关按成员存
 * @param pageTitle 标签页标题里的页面名；在 Bot 页是 Bot 的名称，不给时是 minibot
 */
export function useNotifications(me: Member, pageTitle?: string): void {
  const client = useQueryClient();
  const chats = useQuery(chatQueries.list());
  const navigate = useNavigate();
  const paths = usePaths();
  // 点通知时要用最新的地址拼法和对话列表，事件订阅只建一次。
  const open = useRef<(content: NotifyContent) => void>(() => {});
  useEffect(() => {
    open.current = ({ chatId, focus }) => {
      const chat = client
        .getQueryData<Chat[]>(chatQueries.list().queryKey)
        ?.find((c) => c.id === chatId);
      if (!chat || !participates(chat, me.id)) return;
      // 要滚到某条消息时（任务结果或凭证卡片）带上它：不在最新一页里时对话页会往前取，直到它出来。
      if (focus) {
        const page =
          chat.kind === "bot"
            ? paths.botMessage(chat.botId, focus.messageId)
            : paths.chatMessage(chat.id, focus.messageId);
        return void navigate(focus.anchor ? `${page}#${focus.anchor}` : page);
      }
      void navigate(chat.kind === "bot" ? paths.bot(chat.botId) : paths.chat(chat.id));
    };
  });

  useEffect(() => setNotifyMember(me.id), [me.id]);

  const title = unreadTitle(pageTitle ?? BASE_TITLE, chats.data, me.id);
  useEffect(() => {
    document.title = title;
  }, [title]);
  useEffect(
    () => () => {
      document.title = BASE_TITLE;
    },
    [],
  );

  // 在前台时定期写下时刻，让别的标签页知道不用弹。
  useEffect(() => {
    const beat = () => {
      if (inForeground()) writeJson(FOREGROUND_KEY, { tab: TAB_ID, at: Date.now() });
      // 只清掉自己写的：别的标签页可能刚刚接着到了前台。
      else if (readJson<Foreground | null>(FOREGROUND_KEY, null)?.tab === TAB_ID)
        writeJson(FOREGROUND_KEY, null);
    };
    beat();
    const timer = setInterval(beat, FOREGROUND_BEAT);
    window.addEventListener("focus", beat);
    window.addEventListener("blur", beat);
    document.addEventListener("visibilitychange", beat);
    return () => {
      clearInterval(timer);
      window.removeEventListener("focus", beat);
      window.removeEventListener("blur", beat);
      document.removeEventListener("visibilitychange", beat);
    };
  }, []);

  useEffect(() => {
    let active = true;
    const notifiedKey = `${NOTIFIED_KEY}.${me.id}`;
    const burstKey = `${BURST_KEY}.${me.id}`;
    const currentMember = () => {
      const session = client.getQueryData(accountQueries.session().queryKey);
      return active && session?.state === "signedIn" && session.member.id === me.id;
    };
    const show = (content: NotifyContent) =>
      exclusive(async () => {
        const chat = await currentChat(client, content.chatId, me.id);
        if (!currentMember() || !chat || !notificationsOn() || someTabInForeground()) return;
        const seen = rememberNotified(readJson<string[]>(notifiedKey, []), content.tag);
        if (!seen) return;
        const plan = planNotice(readJson<Burst>(burstKey, NO_BURST), content, Date.now());
        const notification = new Notification(plan.show.title, {
          body: plan.show.body,
          tag: `${me.id}-${plan.show.tag}`,
        });
        writeJson(notifiedKey, seen);
        writeJson(burstKey, plan.next);
        notification.addEventListener("click", () => {
          notification.close();
          if (!currentMember()) return;
          window.focus();
          open.current(plan.show);
        });
      });
    const unsubscribe = subscribeLive({
      onEvent: (event) => {
        if (!notificationsOn() || inForeground() || !currentMember()) return;
        contentFor(client, event, me.id)
          .then((content) => content && show(content))
          .catch((error: unknown) => {
            if (!isCancelledError(error)) console.error("弹通知失败：", error);
          });
      },
    });
    return () => {
      active = false;
      unsubscribe();
    };
  }, [client, me.id]);
}
