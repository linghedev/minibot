/** 对话工作区只关注成员本人刚收到的草稿。游标保留到切换对话为止。 */
import type { Message } from "@minibot/protocol/api";

function newestDelivery(messages: readonly Message[], meId: string) {
  for (let i = messages.length - 1; i >= 0; i--) {
    const message = messages[i]!;
    const part = message.parts.findLast((p) => p.kind === "app" && p.memberId === meId);
    if (part?.kind === "app")
      return {
        key: message.id + ":" + part.appId,
        source: message.id,
        id: part.appId,
        preview: !!part.autoPreview,
        index: i,
      };
  }
}

/** 仅记录最后看过的交付和消息，等待目录返回时仍能辨认本次的新草稿。 */
export type DeliveryCursor = {
  tail: string | undefined;
  seen: string | undefined;
  pending?: { source: string; id: string } | undefined;
};

/** 首屏、补历史和窄屏只更新游标。正在输出的末条回复也可能新增一次交付。 */
export function observeDelivery(
  messages: readonly Message[],
  meId: string,
  wide: boolean,
  previous?: DeliveryCursor,
): DeliveryCursor {
  const tail = messages.at(-1)?.id;
  const latest = newestDelivery(messages, meId);
  const seen = latest?.key;
  if (previous && previous.tail === tail && previous.seen === seen && (wide || !previous.pending))
    return previous;
  if (previous && previous.seen === seen)
    return { tail, seen, pending: wide ? previous.pending : undefined };
  if (previous && wide && latest?.preview) {
    const position =
      previous.tail === undefined
        ? 0
        : messages.findLastIndex((message) => message.id === previous.tail);
    if (position >= 0 && latest.index >= position)
      return { tail, seen, pending: { source: latest.source, id: latest.id } };
  }
  return { tail, seen };
}
