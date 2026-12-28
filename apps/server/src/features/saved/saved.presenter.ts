/** 展开保存时的摘要，时间统一换算成毫秒。 */
import type { SavedItem } from "@minibot/protocol/api";
import type { list } from "./saved.repository.ts";
/** 所有者用成员 ID 识别，同名成员也能区分。 */
export function presentSaved({ item, owner }: Awaited<ReturnType<typeof list>>[number]): SavedItem {
  const { summary, createdAt, ...fields } = item;
  return { ...fields, ...summary, owner, createdAt: createdAt.getTime() };
}
