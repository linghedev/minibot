/** 将阻塞的时间和来源转成网页能直接使用的字段。 */
import type { Blocker } from "@minibot/protocol/api";
import type { listBlockers } from "./blockers.repository.ts";

/** 来源被删除时不提供跳转。 */
export function presentBlocker({
  item,
  chatId,
  botId,
}: Awaited<ReturnType<typeof listBlockers>>[number]): Blocker {
  const { messageId, createdAt, resolvedAt, ...fields } = item;
  return {
    ...fields,
    createdAt: createdAt.getTime(),
    resolvedAt: resolvedAt?.getTime() ?? null,
    source: messageId && chatId ? { messageId, chatId, botId } : null,
  };
}
