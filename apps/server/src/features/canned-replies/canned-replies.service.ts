/** 团队成员共用回复，写入成功后通知所有在线成员。 */
import type { CannedReply, CannedReplyBody } from "@minibot/protocol/api";
import type { Db } from "#core/db/client.ts";
import { AppError } from "#core/errors.ts";
import type { Events } from "#core/ws/events.ts";
import { deleteReply, listReplies, saveReply } from "./canned-replies.repository.ts";

/** 编辑和删除已经不存在的模板会报错。 */
export function createCannedReplyService(db: Db, events: Events) {
  function changed(row: CannedReply | undefined) {
    if (!row) throw new AppError("not-found", "这条常用回复已删除");
    events.publish({ type: "changed", resource: "canned-replies" });
    return row;
  }
  return {
    list: () => listReplies(db),
    save: (body: CannedReplyBody, id?: string) => saveReply(db, body, id).then(changed),
    remove: (id: string) => deleteReply(db, id).then(changed),
  };
}
