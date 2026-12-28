/**
 * 浏览器通知和标签页标题（D3，PRD C-14，DESIGN.md「设置页的『通知』」）里要做的判断，全部是纯函数：
 * 浏览器能不能发通知、一条通知写什么、一下子来很多时怎么合并、标题前面写几条未读。
 * 真正调用 `Notification`、读写浏览器存储、订阅 `/ws` 的代码在 `use-notifications.ts` 和 `prefs.ts`。
 * 不依赖 React 和浏览器，同目录引用，`node --test` 能直接跑。
 *
 * 合并的办法：每 `BURST_MS` 里最多单独弹 `BURST_MAX` 条；超出的不再单独弹，合成一条「还有 N 条」的通知，
 * 用同一个 `tag` 不断替换（系统只留一条、不重复响），窗口过去后计数清零。
 */
import type { Chat, Message, Part, ServerEvent } from "@minibot/protocol/api";
import { runResult, RUN_STATUS_TEXT } from "#lib/chats/run-result.ts";
import { secretAnchor } from "#lib/connections/connections.ts";
import { formatDuration } from "#lib/text/format.ts";
import { zh } from "#lib/text/spacing.ts";

// 回复的第一段最多这么多个字。
const SNIPPET_MAX = 80;
/** 合并窗口的长度，毫秒。 */
export const BURST_MS = 30_000;
/** 一个合并窗口里最多单独弹几条。 */
export const BURST_MAX = 3;
/** 合并成一条时用的 `tag`。 */
export const SUMMARY_TAG = "minibot-more";

/**
 * 这个浏览器现在发通知的情况：`unsupported` 是没有通知接口，或不是安全上下文（用 HTTP 打开、地址不是 localhost）；
 * `denied` 是被拒绝了；`default` 是还没问过；`granted` 是允许了。
 */
export type NotifySupport = "unsupported" | "denied" | "default" | "granted";

/**
 * 判断浏览器发通知的情况。
 * @param env.hasApi 有没有 `Notification`
 * @param env.secure `window.isSecureContext`：HTTPS 或 localhost 才是
 * @param env.permission `Notification.permission`
 */
export function notifySupport(env: {
  hasApi: boolean;
  secure: boolean;
  permission?: NotificationPermission | undefined;
}): NotifySupport {
  if (!env.hasApi || !env.secure) return "unsupported";
  return env.permission ?? "default";
}

/** 标签页的标题：有未读的对话时在前面加上条数，如「(2) minibot」；没有时原样。 */
export function unreadTitle(base: string, chats: readonly Chat[] | undefined): string {
  const n = chats?.filter((c) => c.unread).length ?? 0;
  return n > 0 ? `(${n}) ${base}` : base;
}

/** 一条要弹的通知。`tag` 用来去重：同一条消息在几个标签页里弹的是同一个 `tag`，系统只留一条。 */
export type NotifyContent = {
  title: string;
  body: string;
  tag: string;
} & (
  | { appId: string; chatId?: never; focus?: never }
  | {
      appId?: never;
      chatId: string;
      /** 有定位时滚到这条消息或凭证卡片。 */
      focus?: { messageId: string; anchor?: string };
    }
);

function appText(value: string, fallback: string) {
  const text = value.replace(/\s+/g, " ").trim();
  if (!text || /[<>]|(?:https?:|www\.|javascript:|data:|\p{Bidi_Control})/iu.test(text))
    return fallback;
  const chars = [...text];
  return chars.length > SNIPPET_MAX ? chars.slice(0, SNIPPET_MAX).join("") + "…" : text;
}

/** 应用不能指定跳转目的地。只保留短文本和服务端给出的应用标识，不把正文写进本地去重记录。 */
export function appNotice(
  event: Extract<ServerEvent, { type: "app.notification" }>,
): NotifyContent {
  return {
    title: "应用 · " + appText(event.name, "minibot"),
    body: appText(event.message, "收到了新的应用通知。"),
    tag: "minibot-app-" + event.id,
    appId: event.appId,
  };
}

// 去掉一行开头的 Markdown 记号（标题、引用、列表），通知里只要文字。
const MARKDOWN_LEAD = /^(?:#{1,6}\s+|>\s*|[-*+]\s+|\d+[.)]\s+)/;

/**
 * 回复的第一段：第一段非空的文字（按空行分段），去掉 Markdown 的行首记号和代码的反引号，空白合成一个空格，
 * 超过 `SNIPPET_MAX` 个字时截断并加「…」。没有文字时用 server 替它写的提示（如失败的原因）；都没有时返回空串。
 */
export function firstParagraph(parts: readonly Part[]): string {
  const texts = parts.filter((p) => p.kind === "text").map((p) => p.text);
  const notices = parts.filter((p) => p.kind === "notice").map((p) => p.text);
  for (const source of [texts, notices]) {
    for (const block of source.join("\n\n").split(/\n\s*\n/)) {
      const line = block
        .split("\n")
        .map((l) => l.trim().replace(MARKDOWN_LEAD, ""))
        .join(" ")
        .replaceAll("`", "")
        .replace(/\s+/g, " ")
        .trim();
      if (line === "" || block.trim().startsWith("```")) continue;
      const chars = [...line];
      return chars.length > SNIPPET_MAX ? `${chars.slice(0, SNIPPET_MAX).join("")}…` : line;
    }
  }
  return "";
}

/**
 * 一次任务结束（或例行任务没能执行，只有一条提示）的通知。
 * @param input.botName 回复它的 Bot 的名称
 * @param input.routineName 例行任务触发的那次才有：例行任务的名称
 * @param input.routineOwner 例行任务属于别的 Bot（它的指令 @ 了这个 Bot）时，那个 Bot 的名称
 * @param input.chatName 群聊的名称；在 Bot 自己的对话里时没有
 * @param input.reply 那条回复，`run` 已经结束；只有提示、没有任务时 `run` 没有
 * @returns 任务还没结束时返回 `undefined`
 */
export function runNotice(input: {
  botName: string;
  routineName?: string;
  routineOwner?: string;
  chatName?: string;
  reply: Message;
}): NotifyContent | undefined {
  const { reply } = input;
  const run = reply.run;
  if (run && (run.status === "running" || run.status === "lost")) return undefined;
  let title =
    input.routineName === undefined
      ? input.botName
      : input.routineOwner === undefined
        ? zh`${input.botName}的例行任务「${input.routineName}」`
        : zh`${input.botName} · ${input.routineOwner}的例行任务「${input.routineName}」`;
  if (input.chatName !== undefined) title += `（${input.chatName}）`;
  const result = run && runResult(run.status, reply.parts);
  const head =
    run && result
      ? `${RUN_STATUS_TEXT[result.kind]} · ${formatDuration((run.endedAt ?? run.startedAt) - run.startedAt)}`
      : "未执行";
  const snippet =
    result?.detail && reply.parts.at(-1)?.kind === "notice"
      ? firstParagraph([{ kind: "notice", text: result.detail }])
      : firstParagraph(reply.parts);
  return {
    title,
    body: snippet ? `${head}\n${snippet}` : head,
    tag: `minibot-${reply.id}`,
    chatId: reply.chatId,
    focus: { messageId: reply.id },
  };
}

/** 一张等人填的凭证卡片的通知。同一条消息里的同一张卡片 `tag` 相同。 */
export function secretNotice(input: {
  botName: string;
  chatId: string;
  messageId: string;
  part: Extract<Part, { kind: "secret" }>;
}): NotifyContent {
  return {
    title: zh`${input.botName}要一个凭证`,
    body: zh`连接「${input.part.connection}」要${input.part.name}，到对话里填写。`,
    tag: `minibot-${input.messageId}-${input.part.connectionId}-${input.part.name}`,
    chatId: input.chatId,
    focus: { messageId: input.messageId, anchor: secretAnchor(input.part.connectionId) },
  };
}

/** 合并的状态：这个窗口从什么时候开始、已经单独弹了几条、合并了几条。 */
export type Burst = { since: number; shown: number; merged: number };

/** 还没有弹过任何通知时的状态。 */
export const NO_BURST: Burst = { since: 0, shown: 0, merged: 0 };

/**
 * 决定这一条是单独弹，还是合进「还有 N 条」那一条。
 * @returns `next` 是新的状态；`show` 是要弹的通知：单独弹时是它本身，合并时是一条用 `SUMMARY_TAG` 的汇总，点了打开最新这条对应的对话或应用
 */
export function planNotice(
  burst: Burst,
  content: NotifyContent,
  now: number,
): { next: Burst; show: NotifyContent } {
  const current = now - burst.since >= BURST_MS ? { since: now, shown: 0, merged: 0 } : burst;
  if (current.shown < BURST_MAX)
    return { next: { ...current, shown: current.shown + 1 }, show: content };
  const merged = current.merged + 1;
  return {
    next: { ...current, merged },
    show: {
      title: "minibot",
      body: `还有 ${merged} 条新的结果，最新一条：${content.title}`,
      tag: SUMMARY_TAG,
      ...(content.appId !== undefined ? { appId: content.appId } : { chatId: content.chatId }),
    },
  };
}

/**
 * 记下已经通知过的标记，最多留 `max` 个（先进先出）。
 * @returns 这个标记以前通知过时返回 `undefined`（不要再弹）；否则返回加上它之后的列表
 */
export function rememberNotified(
  seen: readonly string[],
  tag: string,
  max = 200,
): string[] | undefined {
  if (seen.includes(tag)) return undefined;
  return [...seen, tag].slice(-max);
}
