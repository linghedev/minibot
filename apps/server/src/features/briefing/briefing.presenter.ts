/**
 * 把当前回复、仍待处理的例行任务、草稿和凭证卡片合成简报。统计以任务实际结束的团队日期为准，
 * 正在执行的任务即使跨天也显示。工具只拿状态和内部链接，不能把网页条目的其他字段原样转交给模型。
 */
import type { Briefing, BriefingItem, BriefingRun, Connection, Run } from "@minibot/protocol/api";
import type { briefingChats, briefingRuns } from "./briefing.repository.ts";

type Chat = Awaited<ReturnType<typeof briefingChats>>[number];
type Reply = Awaited<ReturnType<typeof briefingRuns>>[number];

/** 待处理数据由原模块判定，简报不持久化这些状态。 */
export type Outstanding<K extends "routine" | "draft"> = K extends "draft"
  ? Omit<Extract<BriefingItem, { kind: "draft" }>, "kind" | "state"> & {
      state: Extract<BriefingItem, { kind: "draft" }>["state"] | "sending";
    }
  : Omit<Extract<BriefingItem, { kind: "routine" }>, "kind">;

/** 普通失败只提醒最近七天，仍能处理的漏跑、草稿和凭证卡片不受这个期限影响。 */
export const FAILURE_WINDOW = 7 * 24 * 60 * 60 * 1000;

type Snapshot = {
  asOf: number;
  timezone: string;
  chats: ReadonlyMap<string, Chat>;
  replies: readonly Reply[];
  current: (id: string) => Run | undefined;
  routines: readonly Outstanding<"routine">[];
  drafts: readonly Outstanding<"draft">[];
  connections: readonly Pick<
    Connection,
    "id" | "enabled" | "name" | "status" | "card" | "updatedAt"
  >[];
  internal?: ReadonlySet<string> | undefined;
};

const calendar = (timezone: string) => new Intl.DateTimeFormat("sv-SE", { timeZone: timezone });

/** 只合并同一业务编号的更新。同一条回复已有具体决定时，保留决定并省略泛泛的失败提醒。 */
export function presentBriefing(input: Snapshot): Briefing {
  const { asOf, timezone, chats, internal } = input;
  const date = calendar(timezone);
  const day = date.format(asOf);
  const today: Briefing["today"] = { succeeded: 0, failed: 0, partial: 0, running: 0, lost: 0 };
  const activity: BriefingRun[] = [];
  const pending = new Map<string, BriefingItem>();
  function add(item: BriefingItem) {
    if (!chats.has(item.chatId)) return;
    if (
      internal &&
      item.kind !== "reply" &&
      !(item.kind === "routine" && item.status === "missed")
    ) {
      if (!item.messageId || !internal.has(item.messageId)) return;
    }
    const key = item.kind + ":" + item.id;
    const previous = pending.get(key);
    if (!previous || previous.at < item.at) pending.set(key, item);
  }
  for (const { id, name, status, enabled, card, updatedAt } of input.connections) {
    if (enabled && status === "waiting" && card)
      add({
        kind: "credential",
        id,
        name,
        chatId: card.chatId,
        messageId: card.messageId,
        at: updatedAt,
      });
  }
  let hasSendingDrafts = false;
  for (const { id, name, botId, chatId, messageId, at, state } of input.drafts) {
    if (state === "sending") {
      if (!internal && chats.has(chatId)) hasSendingDrafts = true;
      continue;
    }
    // 已经确定无法重送的回执只提示一周，此后仍可回原消息核对。
    if (state !== "pending" && at < asOf - FAILURE_WINDOW) continue;
    add({ kind: "draft", id, name, botId, chatId, messageId, at, state });
  }
  for (const { id, name, botId, chatId, routineId, messageId, at, status } of input.routines) {
    if (status !== "missed" && at < asOf - FAILURE_WINDOW) continue;
    add({
      kind: "routine",
      id,
      name,
      botId,
      chatId,
      routineId,
      at,
      status,
      ...(messageId && { messageId }),
    });
  }
  const actionable = new Set([...pending.values()].map((item) => item.messageId));
  for (const row of input.replies) {
    const { id, chatId, botId, messageId } = row;
    if (!chats.has(chatId)) continue;
    const current = input.current(id);
    const status = current?.status ?? row.status;
    if (status === "cancelled") continue;
    const active = status === "running" || status === "lost";
    const at = active ? row.startedAt.getTime() : (current?.endedAt ?? row.endedAt?.getTime());
    if (at === undefined || (!active && at > asOf)) continue;
    if (active || date.format(at) === day) {
      today[status]++;
      activity.push({ chatId, botId, messageId, at, status });
    }
    // 例行任务由发生记录判断是否已恢复。同一次触发可能产生多条回复，不能再次按回复提醒。
    if (
      !row.fireId &&
      !actionable.has(messageId) &&
      (status === "failed" || status === "partial") &&
      at >= asOf - FAILURE_WINDOW
    )
      add({ kind: "reply", id: messageId, chatId, botId, messageId, at, status });
  }
  return {
    asOf,
    timezone,
    today,
    ...(hasSendingDrafts && { hasSendingDrafts }),
    activity: activity.toSorted((a, b) => b.at - a.at || a.messageId.localeCompare(b.messageId)),
    pending: [...pending.values()].toSorted((a, b) => b.at - a.at || a.id.localeCompare(b.id)),
  };
}

/** 公开简报限制返回条目数，保留总数。外发对象、原始输入、凭证名称和错误原文都不交给工具。 */
export function presentTeamBrief(briefing: Briefing, chats: ReadonlyMap<string, Chat>): string {
  const { asOf, timezone, today, pending, activity } = briefing;
  const bots = new Map(
    [...chats.values()].flatMap((chat) =>
      chat.botId ? [[chat.botId, chat.botName] as const] : [],
    ),
  );
  const time = new Intl.DateTimeFormat("sv-SE", {
    timeZone: timezone,
    dateStyle: "short",
    timeStyle: "short",
  });
  const page = pending.slice(0, 20);
  const listed = new Set(page.map((item) => item.messageId));
  function entry(item: BriefingItem | BriefingRun) {
    const chat = chats.get(item.chatId)!;
    const path = chat.botId
      ? "/bots/" + encodeURIComponent(chat.botId)
      : "/chats/" + encodeURIComponent(chat.id);
    const url =
      "kind" in item && item.kind === "routine" && (item.status === "missed" || !item.messageId)
        ? "/bots/" +
          encodeURIComponent(item.botId) +
          "/routines?occurrence=" +
          encodeURIComponent(item.id)
        : path + "?message=" + encodeURIComponent(item.messageId!);
    return {
      kind: "kind" in item ? item.kind : "reply",
      status:
        "status" in item
          ? item.status
          : item.kind === "draft" && item.state !== "pending"
            ? item.state
            : "waiting",
      bot: "botId" in item ? bots.get(item.botId) : (chat.botName ?? undefined),
      chat: chat.name ?? undefined,
      at: time.format(item.at),
      url,
    };
  }
  return JSON.stringify({
    asOf: time.format(asOf),
    timezone,
    today,
    pendingCount: pending.length,
    pending: page.map(entry),
    activity: activity
      .filter((item) => !listed.has(item.messageId))
      .slice(0, 20 - page.length)
      .map(entry),
  });
}
