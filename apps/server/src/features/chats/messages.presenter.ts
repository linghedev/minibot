/**
 * 把 `messages` 表的一行转成接口里的 `Message`。HTTP 响应、`/ws` 的 `message` 事件都用它，这种类型只在这里转换。
 * 执行中的回复在内存里（`live-runs.ts`），它的内容、任务的状态和消息的附件由调用方作为参数传进来。
 */
import type { Author, FileRef, Message, Part, Run } from "@minibot/protocol/api";
import type { MessageRow } from "./messages.repository.ts";

// 消息的作者。例行任务的消息记着它所属的 Bot（`author_id`）和触发时的名称、触发方式。
function authorOf(row: MessageRow): Author {
  if (row.authorKind === "routine")
    return {
      kind: "routine",
      id: row.routineId ?? "",
      botId: row.authorId,
      name: row.routineName ?? "",
      via: row.routineVia ?? "manual",
    };
  return { kind: row.authorKind, id: row.authorId };
}

/** `presentMessage` 里行没有、由调用方给的部分，都可以不给。 */
export type MessageExtra = {
  /** 执行中的回复在内存里的内容，给了就盖过行里的 `parts`。 */
  parts?: Part[] | undefined;
  /** 这条回复的任务，状态已经按机器是否在线换算好。只有 Bot 的回复才有。 */
  run?: Run | undefined;
  /** 这条消息的附件（D7），按显示的顺序；空的不写进结果。 */
  attachments?: FileRef[] | undefined;
};

/** 把一行消息转成接口里的 `Message`。`Date` 在这里转成毫秒。 */
export function presentMessage(row: MessageRow, extra: MessageExtra = {}): Message {
  return {
    id: row.id,
    chatId: row.channelId,
    ...(row.fireId !== null && { fireId: row.fireId }),
    author: authorOf(row),
    ...(row.source && { source: row.source }),
    createdAt: row.createdAt.getTime(),
    parts: extra.parts ?? row.parts,
    ...(row.reference && { reference: row.reference }),
    ...(extra.attachments && extra.attachments.length > 0 && { attachments: extra.attachments }),
    ...(extra.run && { run: extra.run }),
  };
}
