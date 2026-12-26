/**
 * 对话的消息区现在是不是滚动在底部（D3）：由 `ChatPane` 报上来，标记已读（`use-read-tracking.ts`）读它，在底部才算读过。
 * 同一时刻只有一个可见的消息区。记下对话 id，避免切换时用上一个对话的位置把下一条对话标为已读。
 * 只记这一个值，不发请求、不碰缓存，组件可以直接引用。
 */
import { useSyncExternalStore } from "react";

let atBottom: string | undefined;
const bottomListeners = new Set<() => void>();

/** 报告滚动在底部且可见的对话 id。上翻、被抽屉挡住或离开对话时传 undefined。 */
export function reportAtBottom(value: string | undefined): void {
  if (value === atBottom) return;
  atBottom = value;
  for (const listener of bottomListeners) listener();
}

function subscribeBottom(listener: () => void) {
  bottomListeners.add(listener);
  return () => bottomListeners.delete(listener);
}

/** 消息区现在是不是在底部，变化时重新渲染。 */
export function useAtBottom(chatId: string): boolean {
  return useSyncExternalStore(subscribeBottom, () => atBottom === chatId);
}
