/** 群聊编辑只提交本次改动的字段，保留弹窗打开后其他成员所做的修改。 */
import type { Chat, CreateChatBody, UpdateChatBody } from "@minibot/protocol/api";

/** 已限定且成员全被删除时，改名保留空名单；显式选择全团队才提交空数组解除限制。 */
export function groupChatChanges(
  before: Extract<Chat, { kind: "group" }>,
  after: CreateChatBody,
  allowAll = !after.memberBotIds?.length,
): UpdateChatBody {
  const previous = new Set(before.memberBotIds ?? []);
  const members = after.memberBotIds ?? [];
  const lead = after.leadBotId ?? null;
  const changeScope = allowAll
    ? before.memberBotIds !== undefined
    : members.length > 0 &&
      (members.length !== previous.size || members.some((id) => !previous.has(id)));
  return {
    ...(after.name !== before.name && { name: after.name }),
    ...(changeScope && { memberBotIds: allowAll ? [] : members }),
    ...(lead !== (before.leadBotId ?? null) && { leadBotId: lead }),
  };
}
