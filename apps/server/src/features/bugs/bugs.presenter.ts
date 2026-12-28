/** 将数据库时间转成毫秒，并合并来源字段。 */
import type { Bug } from "@minibot/protocol/api";
import type { listBugs } from "./bugs.repository.ts";

/** 原消息被删除后不再提供跳转。 */
export function presentBug({
  bug,
  chatId,
  botId,
}: Awaited<ReturnType<typeof listBugs>>[number]): Bug {
  const { messageId, updatedAt, ...fields } = bug;
  return {
    ...fields,
    updatedAt: updatedAt.getTime(),
    source: messageId && chatId ? { messageId, chatId, botId } : null,
  };
}
