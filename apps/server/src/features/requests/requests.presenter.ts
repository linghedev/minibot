/** 仅返回网页定位原消息需要的编号。 */
import type { PoolRequest } from "@minibot/protocol/api";
import type { readRequests } from "./requests.repository.ts";

/** 群聊的 botId 为空。 */
export function presentRequest({
  request,
  chatId,
  botId,
}: Awaited<ReturnType<typeof readRequests>>[number]): PoolRequest {
  const { messageId, createdAt: _, ...fields } = request;
  return { ...fields, origin: messageId && chatId ? { messageId, chatId, botId } : null };
}
