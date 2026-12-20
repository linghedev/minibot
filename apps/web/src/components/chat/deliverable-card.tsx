/**
 * 对话里的成果卡片（D2）：回复里的 `deliverable` 段画成通用的文件卡片（`components/files/file-card.tsx`），被删后显示「文件已删除」。
 * 卡片画在哪里（交付它的那次 `deliver` 调用的位置，写进了正文的图片不出卡片）由 `lib/chats/deliverables.ts` 的 `placeDeliverables` 决定。
 */
import { FileCard } from "#components/files/file-card.tsx";
import type { DeliverablePart } from "#lib/chats/deliverables.ts";

/**
 * 一张成果卡片。
 * @param props.part 回复里的那一段
 */
export function DeliverableCard({ part }: { part: DeliverablePart }) {
  return <FileCard file={part.file} note={part.note} removed={part.removed} />;
}
