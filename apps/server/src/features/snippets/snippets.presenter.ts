/** 根据原消息是否仍在生成片段的来源信息。 */
import type { Snippet } from "@minibot/protocol/api";
import type { listSnippets } from "./snippets.repository.ts";

/** 只有 Bot 自己的对话带 Bot 编号。 */
export function presentSnippet({
  id,
  title,
  language,
  content,
  description,
  messageId,
  chatId,
  botId,
}: Awaited<ReturnType<typeof listSnippets>>[number]): Snippet {
  return {
    id,
    title,
    language,
    content,
    description,
    source: messageId && chatId ? { messageId, chatId, botId } : null,
  };
}
