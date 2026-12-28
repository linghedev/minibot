/** 网页和工具共用相同的行号、修改人和时间。 */
import type { TableRecord } from "@minibot/protocol/api";
import type { StoredRow } from "./tables.repository.ts";
/** 时间为 Unix 毫秒。 */
export function presentRow({ id, cells, updatedBy, updatedAt }: StoredRow): TableRecord {
  return { id, cells, updatedBy, updatedAt: updatedAt.getTime() };
}
