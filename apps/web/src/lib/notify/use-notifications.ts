/**
 * 外框挂着的时候做两件事（D3）：标签页标题前面写未读对话的条数（页面名由外框给，Bot 页是 Bot 的名称）；网页不在前台时，按 `/ws` 上的事件弹系统通知（PRD C-14）。
 * 写什么、要不要合并由 `notify.ts` 的纯函数决定，这里只接浏览器：`Notification`、`localStorage`、Web Locks、焦点和可见性。
 *
 * 其他成员在正文里 @ 自己时始终允许提醒。其余事件只在对话未设为免打扰时弹：
 * - `run` 事件里任务结束（完成、失败、已停止），不论在哪个对话、谁触发的（自己触发的也弹：人已经切到别的窗口了）；
 * - Bot 名义的、带触发标记、没有任务的消息：例行任务这次没能执行（没有机器、机器离线、没有模型），也是一次结果；
 * - `part` 事件里出现一张 `waiting` 的凭证卡片。
 * 回复的内容先从消息缓存里找，这个对话没取过时向 server 取最新的一页。
 *
 * 「不在前台」是这个浏览器里没有任何一个 minibot 标签页既可见又有焦点。各个标签页把自己在前台的时刻写进 `localStorage`，
 * 弹之前看一眼；几个标签页同时收到同一条事件时，用 Web Locks 排队，已经通知过的标记存在 `localStorage` 里，只弹一次。
 */
import type { Chat, Member, Message, ServerEvent } from "@minibot/protocol/api";
import { type QueryClient, useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect, useRef } from "react";
import { useNavigate } from "react-router";
import { api } from "#lib/api.ts";
import { botQueries } from "#lib/bots/queries.ts";
import { subscribeLive } from "#lib/live/live.ts";
import { flattenMessages, type MessagePages } from "#lib/chats/messages.ts";
import { notificationsOn, setNotifyMember } from "./prefs.ts";
import {
  firstParagraph,
  mentionsMe,
  type Burst,
  NO_BURST,
  type NotifyContent,
  planNotice,
  rememberNotified,
  runNotice,
  secretNotice,
  unreadTitle,
} from "./notify.ts";
import { zh } from "#lib/text/spacing.ts";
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
async function exclusive(work: () => void) {
  const locks = (navigator as Navigator & { locks?: LockManager }).locks;
  if (!locks) return work();
  await locks.request("minibot-notify", async () => work());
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

/** 一条事件要不要弹通知、弹什么。不弹时返回 `undefined`。 */
async function contentFor(
  client: QueryClient,
  event: ServerEvent,
  me: Member,
  prefs: ReadonlyMap<string, { muted?: boolean }>,
): Promise<NotifyContent | undefined> {
  const chats = client.getQueryData<Chat[]>(chatQueries.list().queryKey);
  const bots = client.getQueryData<{ id: string; name: string }[]>(botQueries.list().queryKey);
  const botName = (id: string) => bots?.find((b) => b.id === id)?.name ?? "Bot";
  const chatName = (chatId: string) => {
    const chat = chats?.find((c) => c.id === chatId);
    return chat?.kind === "group" ? chat.name : undefined;
  };
  const forReply = (reply: Message, around: readonly Message[]) => {
    const trigger =
      reply.fireId === undefined
        ? undefined
        : around.find((m) => m.fireId === reply.fireId && m.author.kind === "routine");
    const chat = chatName(reply.chatId);
    return runNotice({
      botName: botName(reply.author.id),
      ...(trigger?.author.kind === "routine" && { routineName: trigger.author.name }),
      ...(trigger?.author.kind === "routine" &&
        trigger.author.botId !== reply.author.id && {
          routineOwner: botName(trigger.author.botId),
        }),
      ...(chat !== undefined && { chatName: chat }),
      reply,
    });
  };

  if (event.type === "message" && mentionsMe(event.message, me)) {
    const { chatId, id, parts } = event.message;
    return {
      chatId,
      title: zh`${chatName(chatId) ?? "对话"}中有人 @ 你`,
      body: firstParagraph(parts),
      tag: "mention-" + id,
      focus: { messageId: id },
    };
  }
  const id =
    event.type === "message" ? event.message.chatId : "chatId" in event ? event.chatId : undefined;
  if (id && prefs.get(id)?.muted) return undefined;
  if (event.type === "run") {
    if (event.run.status === "running" || event.run.status === "lost") return undefined;
    const { message, around } = await findMessage(client, event.chatId, event.messageId);
    if (!message) return undefined;
    return forReply({ ...message, run: event.run }, around);
  }
  if (event.type === "message") {
    const m = event.message;
    if (m.author.kind !== "bot" || m.run || m.fireId === undefined) return undefined;
    const { around } = await findMessage(client, m.chatId, m.id);
    return forReply(m, around);
  }
  if (event.type === "part" && event.part.kind === "secret" && event.part.state === "waiting") {
    const { message } = await findMessage(client, event.chatId, event.messageId);
    const chat = chats?.find((c) => c.id === event.chatId);
    const botId = message?.author.id ?? (chat?.kind === "bot" ? chat.botId : undefined);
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
 * @param prefs 当前成员在此浏览器里保存的对话偏好
 * @param pageTitle 标签页标题里的页面名；在 Bot 页是 Bot 的名称，不给时是 minibot
 */
export function useNotifications(
  me: Member,
  prefs: ReadonlyMap<string, { muted?: boolean }>,
  pageTitle?: string,
): void {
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
      if (!chat) return;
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

  const title = unreadTitle(pageTitle ?? BASE_TITLE, chats.data, prefs);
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
    const show = (content: NotifyContent) =>
      exclusive(() => {
        if (someTabInForeground()) return;
        const seen = rememberNotified(readJson<string[]>(NOTIFIED_KEY, []), content.tag);
        if (!seen) return;
        writeJson(NOTIFIED_KEY, seen);
        const plan = planNotice(readJson<Burst>(BURST_KEY, NO_BURST), content, Date.now());
        writeJson(BURST_KEY, plan.next);
        const notification = new Notification(plan.show.title, {
          body: plan.show.body,
          tag: plan.show.tag,
        });
        notification.addEventListener("click", () => {
          window.focus();
          open.current(plan.show);
          notification.close();
        });
      });
    return subscribeLive({
      onEvent: (event) => {
        if (!notificationsOn() || inForeground()) return;
        contentFor(client, event, me, prefs)
          .then((content) => content && show(content))
          .catch((error: unknown) => console.error("弹通知失败：", error));
      },
    });
  }, [client, me, prefs]);
}
