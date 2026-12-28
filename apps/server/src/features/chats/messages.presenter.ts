/**
 * 把 `messages` 表的一行转成接口里的 `Message`。HTTP 响应、`/ws` 的 `message` 事件都用它，这种类型只在这里转换。
 * 执行中的回复在内存里（`live-runs.ts`），它的内容、任务的状态和消息的附件由调用方作为参数传进来。
 */
import { usesDeviceCopy } from "@minibot/protocol";
import type { Author, FileRef, Message, Part, Run } from "@minibot/protocol/api";
import type { MessageRow } from "./messages.repository.ts";

// 消息的作者。例行任务的消息记着它所属的 Bot（`author_id`）和触发时的名称、触发方式。
type AuthorRow = Pick<
  MessageRow,
  "authorKind" | "authorId" | "routineId" | "routineName" | "routineVia"
>;

function authorOf(row: AuthorRow): Author {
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

/** 搜索只返回命中片段和作者，例行任务沿用触发时的名称。 */
export function presentSearchHit(
  row: AuthorRow & { id: string; chatId: string; text: string; createdAt: Date },
) {
  return {
    id: row.id,
    chatId: row.chatId,
    text: row.text,
    createdAt: row.createdAt.getTime(),
    author: authorOf(row),
  };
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

/** 旧 Runner 可能记录了设备副本的路径和正文，历史查询、重试和中断恢复都只保留可共享的字段。 */
export function presentPart(part: Part): Part {
  if (part.kind !== "tool" || !usesDeviceCopy(part.tool, part.target)) return part;
  return { kind: part.kind, id: part.id, tool: part.tool, target: "", state: part.state };
}

/** 重试保留工具步骤和历次重试，正文由新回复替换。新任务可能复用工具调用编号，旧步骤按原任务和段落位置重新编号。 */
export function retryParts(reply: MessageRow): Part[] {
  const parts = reply.parts.flatMap<Part>((source, index) => {
    const part = presentPart(source);
    if (part.kind === "retry") return [part];
    return part.kind === "tool" ? [{ ...part, id: `previous:${reply.runId}:${index}` }] : [];
  });
  const last = reply.parts.at(-1);
  parts.push({
    kind: "retry",
    mode: "manual",
    ...(last?.kind === "notice" && { reason: last.text }),
  });
  return parts;
}

/** 把一行消息转成接口里的 `Message`。`Date` 在这里转成毫秒。 */
export function presentMessage(row: MessageRow, extra: MessageExtra = {}): Message {
  const attachments = row.reference?.forward?.files ?? extra.attachments;
  return {
    id: row.id,
    chatId: row.channelId,
    ...(row.fireId !== null && { fireId: row.fireId }),
    author: authorOf(row),
    ...(row.source && { source: row.source }),
    createdAt: row.createdAt.getTime(),
    ...(row.editVersion && { editVersion: row.editVersion }),
    ...(row.recalled && { recalled: true }),
    parts: (extra.parts ?? row.parts).map(presentPart),
    ...(row.revision && { revision: row.revision }),
    ...(row.reference && { reference: row.reference }),
    ...(!row.recalled && attachments?.length && { attachments }),
    ...(extra.run && { run: extra.run }),
  };
}
