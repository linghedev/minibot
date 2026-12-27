/**
 * 把 `deliverables` 表的一行和它的文件转成接口里的 `Deliverable`（D2）。全团队的成果、一个 Bot 的成果都用它。
 */
import type { Deliverable } from "@minibot/protocol/api";
import type { DeliverableRow } from "./deliverables.repository.ts";
import { fileRef } from "./files.presenter.ts";
import type { FileRow } from "./files.repository.ts";

/** 把一份成果转成接口里的 `Deliverable`。空着的列（说明、所在的对话和消息）不写进结果；`Date` 在这里转成毫秒。 */
export function presentDeliverable(row: DeliverableRow, file: FileRow): Deliverable {
  return {
    id: row.id,
    botId: row.botId,
    botName: row.botName,
    file: fileRef(file),
    ...(row.note !== null && { note: row.note }),
    ...(row.channelId !== null && { chatId: row.channelId }),
    ...(row.messageId !== null && { messageId: row.messageId }),
    createdAt: row.createdAt.getTime(),
  };
}
