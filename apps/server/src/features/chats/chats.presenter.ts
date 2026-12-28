/**
 * 对话在接口里的样子：对话列表里的 `Chat`、每个成员的未读状态 `ReadState`（D3）、删除群聊前的 `ChatImpact`。
 */
import type { Chat, ChatImpact, ReadState } from "@minibot/protocol/api";
import type { ChatListRow, RoutineInChat } from "./chats.repository.ts";
import type { ReadStateRow } from "./reads.repository.ts";

/**
 * 把一行对话转成接口里的 `Chat`。群聊有成员限制或负责人时才带对应字段；还没有消息时没有 `lastMessageAt`。
 * @param read 发请求的成员在这条对话上的未读状态
 */
export function presentChat(row: ChatListRow, read: ReadState): Chat {
  const last = row.lastMessageAt && {
    lastMessageAt: row.lastMessageAt.getTime(),
    ...(row.preview && { preview: row.preview }),
    ...(row.waiting && { waiting: true }),
  };
  // 表上的约束保证 `bot_id` 和 `name` 恰好有一个有值。
  return row.botId === null
    ? {
        id: row.id,
        kind: "group",
        name: row.name ?? "",
        ...(row.restrictBots && { memberBotIds: row.memberBotIds }),
        ...(row.restrictUsers && { memberUserIds: row.userIds }),
        ...(!row.restrictUsers && row.userIds.length > 0 && { excludedUserIds: row.userIds }),
        ...(row.autoReply && { autoReply: true }),
        ...(row.leadBotId !== null && { leadBotId: row.leadBotId }),
        ...last,
        ...read,
      }
    : { id: row.id, kind: "bot", botId: row.botId, ...last, ...read };
}

/** 把一行未读状态转成接口里的 `ReadState`。从没读过时没有 `readAt`；`Date` 在这里转成毫秒。 */
export function presentReadState(row: ReadStateRow): ReadState {
  return {
    ...(row.readAt !== null && { readAt: row.readAt.getTime() }),
    unread: row.unread,
  };
}

/** 删除一个群聊会一起删掉什么：消息的条数，和把结果发到这里的例行任务。 */
export function presentImpact(messages: number, routines: RoutineInChat[]): ChatImpact {
  return { messages, routines };
}
