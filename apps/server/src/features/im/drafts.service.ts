/**
 * 草稿由 Bot 提出，只有登录成员能修改、取消和确认。确认与排队在同一事务中完成，
 * 发送目标和引用均从原收件读取，网页只带回用于核对的编号。
 */
import type { ImDraftDecision } from "@minibot/protocol/api";
import type { Db } from "#core/db/client.ts";
import { AppError } from "#core/errors.ts";
import { enqueueReply } from "./delivery.service.ts";
import { draftSummary, presentDraft } from "./im.presenter.ts";
import * as repo from "./drafts.repository.ts";
import { origin } from "./queue.repository.ts";

/** 发生冲突时拒绝本次操作，调用方重新读取原卡片，不自动重发决定。 */
export function createDrafts(db: Db) {
  return {
    async outstandingDrafts() {
      return (await repo.pendingDrafts(db)).map(draftSummary);
    },
    async draft(id: string, memberId: string) {
      return presentDraft(await repo.findDraft(db, id, memberId));
    },
    async decideDraft(id: string, memberId: string, body: ImDraftDecision) {
      return db.transaction(async (tx) => {
        const draft = await repo.lockDraft(tx, id);
        if (draft.state !== "pending" || draft.revision !== body.revision)
          throw new AppError("conflict", "草稿已修改或处理，请核对最新内容");
        const allowed = await repo.currentDraft(tx, id, true);
        const row = await repo.findDraft(tx, id, memberId);
        if (!allowed?.origin || !row.current)
          throw new AppError("conflict", "原任务或发送授权已失效，请让 Bot 重新起草");
        if (!row.participant) throw new AppError("conflict", "请先加入群聊再处理草稿");
        if (body.action === "edit") {
          await repo.changeDraft(tx, id, { text: body.text });
        } else {
          if (body.action === "confirm") {
            const from = await origin(tx, allowed.origin);
            if (!from || from.event.id !== draft.eventId || from.place.id !== body.expectedTarget)
              throw new AppError("conflict", "接收方不一致，请重新核对草稿");
            await enqueueReply(tx, from, {
              key: "draft:" + id,
              draftId: id,
              runId: draft.runId,
              messageId: draft.messageId,
              kind: "explicit",
              text: draft.text,
            });
          }
          await repo.changeDraft(tx, id, {
            state: body.action === "cancel" ? "cancelled" : "confirmed",
            decidedBy: memberId,
            decidedAt: new Date(),
          });
        }
        return presentDraft(await repo.findDraft(tx, id, memberId));
      });
    },
  };
}
