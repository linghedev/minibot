/** 简报的原文地址、成员可见范围和时间。共享条目与设备请求分开，组件只需要本人待确认的数量。 */
import type {
  Briefing,
  BriefingItem,
  BriefingRun,
  Chat,
  DeviceRequest,
} from "@minibot/protocol/api";
import { participates } from "#lib/chats/groups.ts";
import { secretAnchor } from "#lib/connections/connections.ts";
import type { paths } from "#lib/paths.ts";

/** 对话名单可能比简报先刷新，离群后立即移除这一群的提醒。 */
export function briefingChats(chats: readonly Chat[] | undefined, memberId: string) {
  return new Map(
    (chats ?? []).filter((chat) => participates(chat, memberId)).map((chat) => [chat.id, chat]),
  );
}

/** 退群事件可能先于下一份简报到达，数量和原文链接要在同一帧消失。 */
export function visibleBriefing(data: Briefing, chats: ReadonlyMap<string, Chat>): Briefing {
  const today = { ...data.today };
  const activity = data.activity.filter((item) => {
    if (chats.has(item.chatId)) return true;
    today[item.status]--;
    return false;
  });
  return {
    ...data,
    today,
    activity,
    pending: data.pending.filter((item) => chats.has(item.chatId)),
  };
}

/** 请求只来自设备所有者的私有列表，memberId 是申请人，不能据此判断所有者。 */
export function decisionCount(
  requests: readonly Pick<DeviceRequest, "id" | "chatId" | "expiresAt">[] | undefined,
  chats: ReadonlyMap<string, Chat>,
  now: number,
) {
  return new Set(requests?.filter((r) => r.expiresAt > now && chats.has(r.chatId)).map((r) => r.id))
    .size;
}

/** 先定位原消息，再按连接编号聚焦凭证卡。没有原消息的例行任务和漏跑按发生记录定位。 */
export function briefingHref(
  item: BriefingItem | BriefingRun,
  chat: Chat,
  to: ReturnType<typeof paths>,
) {
  if ("kind" in item && item.kind === "routine" && (item.status === "missed" || !item.messageId))
    return to.routineOccurrence(item.botId, item.id);
  const page =
    chat.kind === "bot"
      ? to.botMessage(chat.botId, item.messageId!)
      : to.chatMessage(chat.id, item.messageId!);
  return "kind" in item && item.kind === "credential" ? page + "#" + secretAnchor(item.id) : page;
}

/** 今天、昨天、跨年都按团队日期判断，夏令时切换日不按固定的二十四小时回推。 */
export function briefingTime({ asOf, timezone }: Pick<Briefing, "asOf" | "timezone">) {
  const date = new Intl.DateTimeFormat("sv-SE", { timeZone: timezone });
  const clock = new Intl.DateTimeFormat("zh-CN", {
    timeZone: timezone,
    hourCycle: "h23",
    hour: "2-digit",
    minute: "2-digit",
  });
  const today = date.format(asOf);
  const yesterday = new Date(Date.parse(today) - 86_400_000).toISOString().slice(0, 10);
  return (at: number) => {
    const day = date.format(at);
    const time = clock.format(at);
    if (day === today) return time;
    if (day === yesterday) return "昨天 " + time;
    return (day.slice(0, 4) === today.slice(0, 4) ? day.slice(5) : day) + " " + time;
  };
}
