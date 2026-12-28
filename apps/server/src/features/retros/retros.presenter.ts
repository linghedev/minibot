/** 回顾列表和写入响应共用，排除库内排序时间。 */
import type { Retro } from "@minibot/protocol/api";
import type { insert } from "./retros.repository.ts";
/** 仅返回团队可以直接查阅的字段。 */
export function presentRetro(row: Awaited<ReturnType<typeof insert>>): Retro {
  const { id, title, start, end, hostId, hostName, version, published, entries } = row;
  return { id, title, start, end, hostId, hostName, version, published, entries };
}
