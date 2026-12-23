/**
 * 设计稿里看板「记忆」用的团队记忆（D6）：正文来自设计稿的状态（`store.ts`），这里补上最后是谁在什么时候改的。
 */
import type { TeamMemory } from "@minibot/protocol/api";

const HOUR = 3_600_000;

/**
 * 设计稿的团队记忆。
 * @param text 正文，空的时候没有「谁在什么时候改的」
 * @param now 现在的时刻，假的修改时间从它往前推
 */
export function designTeamMemory(text: string, now: number): TeamMemory {
  return {
    text,
    size: new TextEncoder().encode(text).length,
    ...(text.trim() && { updatedAt: now - 3 * HOUR, updatedBy: "bot-fs-26" }),
  };
}
