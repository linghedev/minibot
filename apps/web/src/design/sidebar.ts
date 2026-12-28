/** 设计稿用内存里的正文模拟消息搜索，演示页的侧栏偏好和主页面分开。 */
import type { Message } from "@minibot/protocol/api";
import { useSidebar } from "#lib/chats/sidebar.ts";
import { useDesign } from "./store.ts";

/** 多个侧栏示例在同一页时各传一个不同的后缀。 */
export function useDesignSidebar(suffix = "") {
  const s = useDesign();
  const side = useSidebar(s.meId + suffix, true);
  const matches = designMatches(s.messages, side.q, side.scope);
  return { side, search: { items: matches, loading: !side.q } };
}

/** 用设计稿里的消息模拟服务端按对话过滤和截取片段。 */
export function designMatches(messages: readonly Message[], q: string, scope?: string) {
  return q
    ? messages.toReversed().flatMap((message) => {
        if (scope && message.chatId !== scope) return [];
        const part = message.parts.find(
          (p) => p.kind === "text" && p.text.toLowerCase().includes(q.toLowerCase()),
        );
        if (part?.kind !== "text") return [];
        const at = Math.max(0, part.text.toLowerCase().indexOf(q.toLowerCase()) - 24);
        return [
          {
            id: message.id,
            author: message.author,
            chatId: message.chatId,
            text: part.text.slice(at, at + 144),
            createdAt: message.createdAt,
          },
        ];
      })
    : [];
}
