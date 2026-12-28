/** 把成员选择转换成群聊设置。未编辑的字段不提交，避免冲掉其他人的改名、加入和退出。 */
import type { CreateChatBody, UpdateChatBody } from "@minibot/protocol/api";
import { participates, type GroupChat } from "#lib/chats/groups.ts";

function sameList(before: string[] | undefined, after: string[] | undefined) {
  if (!before || !after) return before === after;
  const ids = new Set(before);
  return ids.size === after.length && after.every((id) => ids.has(id));
}

/** 留空的群名由前三位成员组成，保留完整字符，名称里能看见被略去的人数。 */
export function suggestedGroupName(members: readonly { name: string }[]): string {
  const names = members.slice(0, 3).map(({ name }) => {
    let short = "";
    for (const character of name) {
      if (short.length + character.length > 8) return short + "…";
      short += character;
    }
    return short;
  });
  return names.join("、") + (members.length > 3 ? `等 ${members.length} 位` : "");
}

/**
 * 只记住手工改动的人。弹窗开着时有人加入或退出，其余行随最新群名单更新。
 * 未编辑保留原范围，null 主动恢复全员，空 Map 表示固定为目前参与的人。
 */
export function groupPeople<T extends { id: string }>(
  directory: readonly T[],
  current: GroupChat | undefined,
  changes: ReadonlyMap<string, boolean> | null | undefined,
) {
  const joined = (id: string) => !current || participates(current, id);
  const people = directory.filter(({ id }) => changes === null || (changes?.get(id) ?? joined(id)));
  const ids =
    changes === undefined
      ? current?.memberUserIds
      : changes === null
        ? null
        : people.map(({ id }) => id);
  return {
    people,
    ids,
    edit(selected: readonly string[]) {
      const chosen = new Set(selected);
      return new Map(
        directory
          .filter(({ id }) => joined(id) !== chosen.has(id))
          .map(({ id }) => [id, chosen.has(id)]),
      );
    },
  };
}

/** 每次改动都以当时看见的名单和接话方式为准。新建时没有原群。 */
export type BotEdits = {
  base: GroupChat | undefined;
  ids: string[] | undefined;
  reply: string;
};

function replyMode(chat?: GroupChat) {
  if (chat?.leadBotId) return `lead:${chat.leadBotId}`;
  return !chat || chat.autoReply ? "auto" : "mention";
}

/** 合并双方在指定名单里的增删。并发切换全部、纯人群或负责人冲突时，须重新核对。 */
export function groupBots(current: GroupChat | undefined, edits: BotEdits | undefined) {
  const live = {
    ids: current ? current.memberBotIds : [],
    reply: replyMode(current),
    conflict: false,
  };
  if (!edits) return live;
  const { base, ids, reply } = edits;
  const local = { ids, reply, conflict: false };
  if (!base || !current) return local;
  const before = base.memberBotIds;
  const latest = current.memberBotIds;
  const ownList = !sameList(before, ids);
  const otherList = !sameList(before, latest);
  const ownMode = reply !== replyMode(base);
  const otherMode = live.reply !== replyMode(base);
  if (!ownList && !ownMode) return live;
  if (!otherList && !otherMode) return local;
  if (sameList(ids, latest) && reply === live.reply) return live;
  const conflict = { ...local, conflict: true };
  if (ownMode && otherMode && reply !== live.reply) return conflict;
  let merged = ownList ? ids : latest;
  if (ownList || otherList) {
    if (!before?.length || !ids?.length || !latest?.length) return conflict;
    // 先保留对方添加的和双方都没动过的，再追加自己添加的，避免重新邀请对方移走的 Bot。
    const kept = latest.filter((id) => !before.includes(id) || ids.includes(id));
    merged = [...kept, ...ids.filter((id) => !before.includes(id) && !kept.includes(id))];
    if (!merged.length) return conflict;
  }
  const mode = ownMode ? reply : live.reply;
  if (mode.startsWith("lead:") && merged && !merged.includes(mode.slice(5))) return conflict;
  return { ids: merged, reply: mode, conflict: false };
}

/** 只提交改动，并带上这些字段对应的最新原值供服务端核对。只有主动恢复全员才清掉退出记录。 */
export function groupChatChanges(
  before: GroupChat,
  after: CreateChatBody,
  restoreAll = false,
): UpdateChatBody {
  const members = after.botScope === "all" ? undefined : after.memberBotIds;
  const lead = after.leadBotId ?? null;
  const changePeople =
    !sameList(before.memberUserIds, after.memberUserIds) ||
    (restoreAll && !!before.excludedUserIds?.length);
  const changeName = after.name !== before.name;
  const changeBots = !sameList(before.memberBotIds, members);
  const changeLead = lead !== (before.leadBotId ?? null);
  const changeAuto = !!before.autoReply !== !!after.autoReply;
  const checkBots = changeBots || changeLead || changeAuto;
  if (!changePeople && !changeName && !checkBots) return {};
  return {
    ...(changeName && { name: after.name }),
    ...(changeBots &&
      (members ? { botScope: "selected", memberBotIds: members } : { botScope: "all" })),
    ...(changePeople && { memberUserIds: after.memberUserIds ?? null }),
    ...(changeLead && { leadBotId: lead }),
    ...(changeAuto && { autoReply: !!after.autoReply }),
    expected: {
      ...(changeName && { name: before.name }),
      ...(changePeople && {
        memberUserIds: before.memberUserIds ?? null,
        excludedUserIds: before.excludedUserIds ?? [],
      }),
      ...(checkBots && {
        memberBotIds: before.memberBotIds ?? null,
        leadBotId: before.leadBotId ?? null,
        autoReply: !!before.autoReply,
      }),
    },
  };
}

/** 全员时只在这次开关上变更范围。点某一行改为固定名单，保留其他已选条目。 */
export function toggleMember(ids: string[], id: string) {
  return ids.includes(id) ? ids.filter((candidate) => candidate !== id) : [...ids, id];
}
