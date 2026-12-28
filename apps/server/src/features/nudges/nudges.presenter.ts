/** 把催办时间转成毫秒，按原对话类型提供定位信息。 */
import type { Nudge } from "@minibot/protocol/api";
import type { listNudges } from "./nudges.repository.ts";

/** 直接催成员或原消息已删除时没有定位信息。 */
export function presentNudge({
  item,
  chatId,
  botId,
}: Awaited<ReturnType<typeof listNudges>>[number]): Nudge {
  const { id, senderId, recipientId, note, remindAt, handledAt, messageId } = item;
  return {
    id,
    senderId,
    recipientId,
    note,
    remindAt: remindAt.getTime(),
    handledAt: handledAt?.getTime() ?? null,
    source: messageId && chatId ? { messageId, chatId, botId } : null,
  };
}
