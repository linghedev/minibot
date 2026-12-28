/** 审批列表的时间统一用毫秒，失效的来源不再提供跳转。 */
import type { TeamApproval } from "@minibot/protocol/api";
import type { listApprovals } from "./approvals.repository.ts";

/** 群聊使用对话编号，单独对话另带 Bot 编号。 */
export function presentApproval({
  record,
  chatId,
  botId,
}: Awaited<ReturnType<typeof listApprovals>>[number]): TeamApproval {
  const { requesterId, approverId, createdAt, decidedAt, messageId, ...rest } = record;
  return {
    ...rest,
    createdAt: createdAt.getTime(),
    ...(requesterId && { requesterId }),
    ...(approverId && { approverId }),
    ...(decidedAt && { decidedAt: decidedAt.getTime() }),
    ...(messageId && chatId && { source: { messageId, chatId, ...(botId && { botId }) } }),
  };
}
