/** 团队审批只通知发起人和审批人，不调用任务或发布接口。 */
import type { CreateApproval, DecideApproval } from "@minibot/protocol/api";
import type { Db } from "#core/db/client.ts";
import { AppError } from "#core/errors.ts";
import type { Events } from "#core/ws/events.ts";
import * as repo from "./approvals.repository.ts";
import { presentApproval } from "./approvals.presenter.ts";

/** 每次写入成功后再通知双方重新取列表。 */
export function createApprovalsService(db: Db, events: Events) {
  function notify(requester: string | null, approver: string) {
    for (const id of [requester, approver])
      if (id) events.publishToMember(id, { type: "changed", resource: "approvals" });
  }
  return {
    async list(member: string) {
      return (await repo.listApprovals(db, member)).map(presentApproval);
    },
    async create(member: string, body: CreateApproval) {
      if (member === body.approverId) throw new AppError("invalid", "请选择其他成员审批");
      await repo.insertApproval(db, member, body);
      notify(member, body.approverId);
    },
    async decide(member: string, id: string, body: DecideApproval) {
      const row = await repo.decide(db, id, member, body);
      if (!row) {
        if (await repo.assigned(db, id, member))
          throw new AppError("conflict", "这条审批已经处理过了");
        throw new AppError("not-found", "没有这条待你审批的事项");
      }
      notify(row.requesterId, member);
    },
  };
}
