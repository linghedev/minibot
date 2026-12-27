/** 设计稿用内存里的正文模拟消息搜索，演示页的侧栏偏好和主页面分开。 */
import { useSidebar } from "#lib/chats/sidebar.ts";
import { useDesign } from "./store.ts";

/** 多个侧栏示例在同一页时各传一个不同的后缀。 */
export function useDesignSidebar(suffix = "") {
  const s = useDesign();
  const side = useSidebar(s.meId + suffix, true);
  const matches = side.q
    ? s.messages.toReversed().flatMap((message) => {
        if (side.scope && message.chatId !== side.scope) return [];
        const part = message.parts.find(
          (p) => p.kind === "text" && p.text.toLowerCase().includes(side.q.toLowerCase()),
        );
        if (part?.kind !== "text") return [];
        const at = Math.max(0, part.text.toLowerCase().indexOf(side.q.toLowerCase()) - 24);
        return [
          {
            id: message.id,
            chatId: message.chatId,
            text: part.text.slice(at, at + 144),
            createdAt: message.createdAt,
          },
        ];
      })
    : [];
  return { side, search: { items: matches, loading: !side.q } };
}
