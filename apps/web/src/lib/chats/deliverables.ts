/**
 * 一条回复里的成果（D2）显示在哪里：成果卡片放在交付它的那次 `deliver` 调用的位置（PRD F-3）；
 * Bot 写进正文的图片（单独一行的 `![说明](/api/files/<文件 id>?inline=1)`）只在正文里显示，不再出卡片，那次调用也不显示。
 * 不含界面，由 `components/chat/part-kinds.tsx` 显示。哪些 `deliver` 调用不算工作记录的一步，判断在 `work-log.ts`，两边要一致。
 */
import { fileIdOfImageSrc } from "@minibot/protocol";
import type { Part } from "@minibot/protocol/api";
import { parseBlocks } from "#lib/text/markdown.ts";

/** 回复里的一份成果。 */
export type DeliverablePart = Extract<Part, { kind: "deliverable" }>;

/** 文档导出与普通文件交付共用卡片，文档的其他操作仍显示在工作记录里。 */
export function isFileDelivery(part: Extract<Part, { kind: "tool" }>) {
  return (
    part.state === "ok" &&
    (part.tool === "deliver" || (part.tool === "doc" && /^export(?: |$)/.test(part.target)))
  );
}

/**
 * 正文里显示成图片的文件：各段文字里单独一行、地址指向 server 上文件的图片。
 * @returns 文件 id
 */
export function inlineImageFiles(parts: readonly Part[]): ReadonlySet<string> {
  const ids = new Set<string>();
  for (const part of parts) {
    // 多数回复里没有图片，先看一眼有没有这种地址，没有就不解析。
    if (part.kind !== "text" || !part.text.includes("/api/files/")) continue;
    for (const block of parseBlocks(part.text)) {
      const id = block.kind === "image" ? fileIdOfImageSrc(block.src) : undefined;
      if (id) ids.add(id);
    }
  }
  return ids;
}

/**
 * 一条回复里，成功的 `deliver` 调用换成它交付的成果卡片（PRD F-3：卡片在这次调用的位置），写进了正文的图片不出卡片。
 * @returns `byCall`：成功的那次调用的 id → 要画在那里的卡片；交付的都写进了正文时是空数组，那一行调用也不再显示。
 *   `placed`：不用在自己的位置再画的成果（已经画在调用的位置，或者显示在正文里）。
 *   调用还在执行或失败了的，卡片画在它自己的位置，调用照常显示
 */
export function placeDeliverables(parts: readonly Part[]): {
  byCall: ReadonlyMap<string, DeliverablePart[]>;
  placed: ReadonlySet<string>;
} {
  const ok = new Set(parts.flatMap((p) => (p.kind === "tool" && isFileDelivery(p) ? [p.id] : [])));
  const inline = inlineImageFiles(parts);
  const byCall = new Map<string, DeliverablePart[]>();
  const placed = new Set<string>();
  for (const p of parts) {
    if (p.kind !== "deliverable") continue;
    const shownInline = inline.has(p.file.id);
    if (shownInline) placed.add(p.deliverableId);
    if (!ok.has(p.toolCallId)) continue;
    const cards = byCall.get(p.toolCallId) ?? [];
    if (!shownInline) cards.push(p);
    byCall.set(p.toolCallId, cards);
    placed.add(p.deliverableId);
  }
  return { byCall, placed };
}

/**
 * 正文里一张图片对应的成果：这条回复里交付了这个文件时有，用来打开预览、看它有没有被删；引用的是别处的文件时没有。
 * @param fileId 图片地址里的文件 id
 */
export function deliverableOfFile(
  parts: readonly Part[],
  fileId: string,
): DeliverablePart | undefined {
  return parts.find((p): p is DeliverablePart => p.kind === "deliverable" && p.file.id === fileId);
}
