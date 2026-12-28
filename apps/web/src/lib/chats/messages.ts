/**
 * 一个对话的消息在请求缓存里怎么存、怎么改。不依赖 React，`lib/live/events.ts` 和 `queries.ts` 共用。
 *
 * 缓存是 TanStack Query 的分页数据：`pages[0]` 是最新的一页，往后是越来越早的页，每页里的消息从早到晚排。
 * `/ws` 上来的新消息都加进 `pages[0]`，所以它可能比一页的条数多。每次改动只换掉变了的那条消息和它所在的页，
 * 其余消息还是原来的对象，页面据此只重画变了的那条（`components/chat/conversation.tsx` 里的 `memo`）。
 */
import { messageReference } from "@minibot/protocol/api";
import type {
  Reaction,
  ReactionBody,
  Message,
  MessagePage,
  Part,
  ServerEvent,
} from "@minibot/protocol/api";

/** 一个对话的消息缓存，和 TanStack Query 的 `InfiniteData<MessagePage, string | undefined>` 一致。 */
export type MessagePages = {
  pages: MessagePage[];
  /** 每一页请求时的 `before`；最新一页是 `undefined`。这里不读它，只原样保留。 */
  pageParams: unknown[];
};

/** 把分页的消息排成一串，从早到晚。同一条消息出现在两页里时（翻页期间来了新消息）只留一份。 */
export function flattenMessages(data: MessagePages | undefined): Message[] {
  if (!data) return [];
  const seen = new Set<string>();
  const out: Message[] = [];
  for (let i = data.pages.length - 1; i >= 0; i--)
    for (const m of data.pages[i]!.messages) {
      if (seen.has(m.id)) continue;
      seen.add(m.id);
      out.push(m);
    }
  return out;
}

/** 翻到更早一页时的 `before`：手里最早一条消息的 id。没有更早的时返回 `undefined`。 */
export function olderCursor(oldest: MessagePage): string | undefined {
  return oldest.hasMore ? oldest.messages[0]?.id : undefined;
}

const hasMessage = (data: MessagePages, id: string) =>
  data.pages.some((p) => p.messages.some((m) => m.id === id));

/**
 * 把一条消息加进缓存，按 `createdAt` 插在最新一页里。已经有这条消息（自己发的、或者取回来的那一页已经包含它）时不改：
 * 已有的那份可能比事件里的新（Bot 的回复在 `message` 事件里 `parts` 是空的）。
 * @returns 没有变化时返回原对象
 */
export function insertMessage(data: MessagePages, message: Message): MessagePages {
  if (hasMessage(data, message.id)) return data;
  const [newest, ...rest] = data.pages;
  if (!newest) return { pages: [{ messages: [message], hasMore: false }], pageParams: [undefined] };
  const list = [...newest.messages];
  let at = list.length;
  while (at > 0 && list[at - 1]!.createdAt > message.createdAt) at--;
  list.splice(at, 0, message);
  return { ...data, pages: [{ ...newest, messages: list }, ...rest] };
}

/**
 * 改缓存里的一条消息。
 * @param update 返回新的消息；返回原对象表示不改
 * @returns 找不到这条消息时返回 `undefined`；没有变化时返回原对象
 */
export function updateMessage(
  data: MessagePages,
  id: string,
  update: (message: Message) => Message,
): MessagePages | undefined {
  for (const [p, page] of data.pages.entries()) {
    const i = page.messages.findIndex((m) => m.id === id);
    if (i < 0) continue;
    const old = page.messages[i]!;
    const next = update(old);
    if (next === old) return data;
    const messages = page.messages.with(i, next);
    return { ...data, pages: data.pages.with(p, { ...page, messages }) };
  }
  return undefined;
}

/**
 * 一条事件能不能接到手里的段落上。`ok` 带新的段落；`skip` 是事件比手里的旧，忽略即可；
 * `stale` 是手里的数据缺了中间的事件，要整份重新取。
 */
export type PartsChange = { kind: "ok"; parts: Part[] } | { kind: "skip" } | { kind: "stale" };

/**
 * 给第 `index` 段追加文字（`part.delta`）。这一段还不存在、而且正好是下一段时，先建一段空的文字。
 * 增量只会发给最后一段：针对更早的段落的增量说明手里那一段已经写完（重取回来的是完整的段落），忽略它；
 * 跳过了中间的段落、或者那一段不是文字，说明漏了事件。
 */
export function appendDelta(parts: readonly Part[], index: number, text: string): PartsChange {
  if (index === parts.length) return { kind: "ok", parts: [...parts, { kind: "text", text }] };
  if (index < parts.length - 1) return { kind: "skip" };
  const last = parts[index];
  if (index > parts.length || last?.kind !== "text") return { kind: "stale" };
  return { kind: "ok", parts: parts.with(index, { kind: "text", text: last.text + text }) };
}

/** 第 `index` 段整段换成 `part`（`part` 事件）；正好是下一段时加在最后。跳过了中间的段落说明漏了事件。 */
export function replacePart(parts: readonly Part[], index: number, part: Part): PartsChange {
  if (index > parts.length) return { kind: "stale" };
  // 自动重试前，runner 用空文字撤回未写完的增量。重取后同一位置可能已经是下一次输出。
  if (part.kind === "text" && !part.text) {
    if (index !== parts.length - 1 || parts[index]?.kind !== "text") return { kind: "skip" };
    return { kind: "ok", parts: parts.slice(0, index) };
  }
  return { kind: "ok", parts: index === parts.length ? [...parts, part] : parts.with(index, part) };
}

type Delta = Extract<ServerEvent, { type: "part.delta" }>;

/**
 * 把连续几条追加到同一条消息同一段的增量合成一条，顺序不变。流式输出时一次回复有几百条增量，
 * 合并后一帧只改一次缓存。
 */
export function mergeDeltas(deltas: readonly Delta[]): Delta[] {
  const out: Delta[] = [];
  for (const d of deltas) {
    const last = out.at(-1);
    if (last && last.messageId === d.messageId && last.index === d.index)
      out[out.length - 1] = { ...last, text: last.text + d.text };
    else out.push(d);
  }
  return out;
}

/** 消息有没有正在执行的任务；`botId` 给了时只看这个 Bot 的回复。 */
export function isRunning(message: Message, botId?: string): boolean {
  return (
    message.run?.status === "running" &&
    message.author.kind === "bot" &&
    (botId === undefined || message.author.id === botId)
  );
}

/** 原位替换已有消息和跨页引用。不把未加载的旧消息插到最新一页。 */
export function reviseMessage(data: MessagePages, message: Message): MessagePages {
  const reference = messageReference(message);
  if (message.recalled && !message.parts.length) reference.text = "已撤回";
  if (
    data.pages.some((page) =>
      page.messages.some(
        (item) => item.id === message.id && (item.editVersion ?? 0) > (message.editVersion ?? 0),
      ),
    )
  )
    return data;
  return {
    ...data,
    pages: data.pages.map((page) => ({
      ...page,
      messages: page.messages.map((item) => {
        if (item.id === message.id) return message;
        if (item.reference?.id === message.id) return { ...item, reference };
        return item;
      }),
    })),
  };
}

/** HTTP 响应、实时事件和翻页后的重放都可以重复应用同一个目标状态。 */
export function updateReactions(
  list: Reaction[],
  { kind, active, memberId }: ReactionBody & { memberId: string },
): Reaction[] {
  const index = list.findIndex((r) => r.memberId === memberId && r.kind === kind);
  const present = index >= 0;
  if (present === active) return list;
  return active ? [...list, { kind, memberId }] : list.toSpliced(index, 1);
}

/** 没有变化时沿用原消息，避免重复渲染。 */
export function withReaction(
  message: Message,
  change: ReactionBody & { memberId: string },
): Message {
  const list = message.reactions ?? [];
  const reactions = updateReactions(list, change);
  return reactions === list ? message : { ...message, reactions };
}
