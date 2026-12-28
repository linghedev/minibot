/** 站内催办只通知参与的两个人。到时由网页按列表中的时间显示提醒。 */
import type { CreateNudgeBody } from "@minibot/protocol/api";
import type { Db } from "#core/db/client.ts";
import { AppError } from "#core/errors.ts";
import type { Events } from "#core/ws/events.ts";
import { listNudges, insertNudge, finishNudge } from "./nudges.repository.ts";
import { presentNudge } from "./nudges.presenter.ts";

/** 接口需要的催办操作。 */
export type NudgesService = ReturnType<typeof createNudgesService>;
/** 写入成功后通知双方刷新个人列表。 */
export function createNudgesService({ db, events }: { db: Db; events: Events }) {
  function notify(senderId: string, recipientId: string) {
    for (const id of [senderId, recipientId])
      events.publishToMember(id, { type: "changed", resource: "nudges" });
  }
  return {
    async list(memberId: string) {
      return (await listNudges(db, memberId)).map(presentNudge);
    },
    async create(senderId: string, body: CreateNudgeBody) {
      if (senderId === body.recipientId) throw new AppError("invalid", "请选择其他成员");
      await insertNudge(db, { ...body, senderId, remindAt: new Date(body.remindAt) });
      notify(senderId, body.recipientId);
    },
    async finish(id: string, memberId: string, action: "handle" | "cancel") {
      const row = await finishNudge(db, id, memberId, action === "handle");
      if (!row) throw new AppError("not-found", "没有可操作的待处理催办");
      notify(row.senderId, row.recipientId);
    },
  };
}
