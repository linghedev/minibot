/** 群聊名单用于展示和提醒。缺省的名单随团队增减，显式的空名单表示没有成员。 */
import type { Chat, Member, Message } from "@minibot/protocol/api";

/** 群聊设置和成员来自同一条对话，未读仍按当前账号计算。 */
export type GroupChat = Extract<Chat, { kind: "group" }>;

/** 单聊全员参加。群聊没取到账号时，只有未排除任何人的全员群能确定当前成员在内。 */
export function participates(chat: Chat, id: string | undefined): boolean {
  if (chat.kind === "bot") return true;
  if (id === undefined) return !chat.memberUserIds && !chat.excludedUserIds?.length;
  return chat.memberUserIds?.includes(id) ?? !chat.excludedUserIds?.includes(id);
}

function select<T extends { id: string }>(items: readonly T[], ids: string[]) {
  const directory = new Map(items.map((item) => [item.id, item]));
  return ids.flatMap((id) => directory.get(id) ?? []);
}

/** 指定名单保持选择顺序，已删除的账号和 Bot 不显示。 */
export function groupRoster<T extends { id: string }>(
  chat: GroupChat,
  members: readonly Member[],
  bots: readonly T[],
) {
  return {
    people: chat.memberUserIds
      ? select(members, chat.memberUserIds)
      : members.filter(({ id }) => participates(chat, id)),
    bots: chat.memberBotIds ? select(bots, chat.memberBotIds) : bots,
  };
}

/** 显示所有正在处理的 Bot，插话目标只包括普通会话。 */
export function groupActivity(messages: readonly Message[]) {
  const active = new Set<string>();
  const running = new Set<string>();
  for (const { author, run, fireId } of messages) {
    if (author.kind !== "bot" || run?.status !== "running") continue;
    active.add(author.id);
    if (!fireId && !run.independent) running.add(author.id);
  }
  return { active, running };
}

/** 仅从同一个账号的返回值合并设置，实时消息和已读事件可能先于设置请求到达。 */
export function mergeGroupSettings(current: GroupChat, saved: GroupChat, memberId: string) {
  const { name, autoReply, memberUserIds, excludedUserIds, memberBotIds, leadBotId } = saved;
  const joined = participates(saved, memberId);
  const same = joined === participates(current, memberId);
  const { readAt, ...rest } = current;
  const position = same ? readAt : saved.readAt;
  return {
    ...rest,
    name,
    autoReply,
    memberUserIds,
    excludedUserIds,
    memberBotIds,
    leadBotId,
    ...(position !== undefined && { readAt: position }),
    unread: joined && (same ? current.unread : saved.unread),
  };
}
