/**
 * 未读（D3）在请求缓存里怎么变：收到 `read` 事件时改对话列表里那条对话的 `readAt` 和 `unread`；收到别人的新消息、
 * Bot 的回复做完时把那条对话标成未读；标记已读时先在本地消掉。另有「现在该不该标记已读」的判断。
 * 只有纯函数，由 `lib/live/events.ts` 和 `use-read-tracking.ts` 调用。
 *
 * 未读的定义和 server 一致（`@minibot/protocol/api` 的 `ReadState`）：自己发的不算；Bot 的回复执行中不算，做完才算。
 */
import type { Chat, Message, ServerEvent, SessionState } from "@minibot/protocol/api";
import { accountQueries } from "#lib/account/queries.ts";
import type { EventCache } from "#lib/live/events.ts";
import { chatQueries } from "./queries.ts";
import { participates } from "./groups.ts";

function patchChat(
  cache: EventCache,
  chatId: string,
  update: (chat: Chat) => Chat,
  me = meOf(cache),
) {
  cache.setQueryData<Chat[]>(chatQueries.list().queryKey, (chats) => {
    if (!chats?.some((c) => c.id === chatId)) return undefined;
    return chats.map((c) => {
      if (c.id !== chatId) return c;
      if (!participates(c, me)) return c.unread ? { ...c, unread: false } : c;
      return update(c);
    });
  });
}

// 当前成员的 id。`EventCache` 只有改的操作：更新函数返回 `undefined` 表示不改，借它读出来。
function meOf(cache: EventCache): string | undefined {
  let me: string | undefined;
  cache.setQueryData<SessionState>(accountQueries.session().queryKey, (session) => {
    if (session?.state === "signedIn") me = session.member.id;
    return undefined;
  });
  return me;
}

/** 收到 `read` 事件：当前成员在某个浏览器里把一条对话读到了 `readAt`。比手里的 `readAt` 早的事件不用（只往后推）。 */
export function applyRead(cache: EventCache, event: Extract<ServerEvent, { type: "read" }>): void {
  patchChat(cache, event.chatId, (chat) =>
    (chat.readAt ?? 0) > event.readAt
      ? chat
      : { ...chat, readAt: event.readAt, unread: event.unread },
  );
}

/**
 * 一条新消息会不会让对话变成未读：当前成员自己发的不会，Bot 还在执行的回复（任务开始时发出的那条空回复）不会，其余都会。
 * @param meId 当前成员的 id；不知道时（还没取到登录状态）按别人发的算
 */
export function makesUnread(message: Message, meId: string | undefined): boolean {
  if (message.author.kind === "member") return message.author.id !== meId;
  if (message.run && (message.run.status === "running" || message.run.status === "lost"))
    return false;
  return true;
}

/** 收到一条新消息：不是当前成员自己发的就把那条对话标成未读（正在看、滚动在底部的对话由页面随后标记已读）。 */
export function markUnread(cache: EventCache, message: Message): void {
  const me = meOf(cache);
  if (!makesUnread(message, me)) return;
  patchChat(
    cache,
    message.chatId,
    (chat) =>
      chat.unread || (chat.readAt ?? -1) >= (message.run?.endedAt ?? message.createdAt)
        ? chat
        : { ...chat, unread: true },
    me,
  );
}

/** 收到 `run` 事件：任务结束（完成、失败、已停止）时，它的回复这时才算一条新消息，对话标成未读。 */
export function markRunEnded(
  cache: EventCache,
  event: Extract<ServerEvent, { type: "run" }>,
): void {
  if (event.run.status === "running" || event.run.status === "lost") return;
  patchChat(cache, event.chatId, (chat) =>
    chat.unread || (event.run.endedAt !== undefined && (chat.readAt ?? -1) >= event.run.endedAt)
      ? chat
      : { ...chat, unread: true },
  );
}

/** 标记已读的请求发出时先在本地消掉，不等 `read` 事件。server 算出来仍是未读时，事件会把它改回来。 */
export function clearUnread(cache: EventCache, chatId: string): void {
  patchChat(cache, chatId, (chat) => (chat.unread ? { ...chat, unread: false } : chat));
}

/** 判断要不要标记已读时看的几样东西。 */
export type ReadSight = {
  /** 这条对话在列表里是不是未读。不是未读时不用发请求（自己发的消息 server 已经算读过了）。 */
  unread: boolean;
  /** 消息区是不是滚动在底部。 */
  atBottom: boolean;
  /** 标签页是不是可见（`document.visibilityState`）。窗口没有焦点但看得见时也算。 */
  visible: boolean;
  /** 最后一条消息的标记（`readMark`），没有消息时没有。 */
  mark?: string | undefined;
  /** 上一次为这条对话发过的标记。同一个标记只发一次，免得 server 算出来仍是未读时反复请求。 */
  sent?: string | undefined;
};

/** 打开着的对话现在该不该标记已读：未读、在底部、页面可见、有消息，并且这个位置还没标记过。 */
export function shouldMarkRead(sight: ReadSight): boolean {
  return (
    sight.unread &&
    sight.atBottom &&
    sight.visible &&
    sight.mark !== undefined &&
    sight.mark !== sight.sent
  );
}

/**
 * 原地重试不会改变最后一条消息的编号。排在它之前的回复也可能刚重试完，按最近结束的任务区分两次已读。
 */
export function readMark(message: Message, messages: readonly Message[] = [message]): string {
  const running = message.run?.status === "running" || message.run?.status === "lost";
  let latest = message.createdAt;
  let task = "";
  for (const { run } of messages) {
    if (run?.endedAt !== undefined && run.endedAt >= latest) {
      latest = run.endedAt;
      task = ":" + run.id;
    }
  }
  return `${message.id}:${running ? "running" : "done"}${task}`;
}
