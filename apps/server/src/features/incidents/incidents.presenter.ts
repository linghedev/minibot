/** 事故接口统一使用毫秒时间戳。 */
import { incidentStatus, type Incident } from "@minibot/protocol/api";
import type { incidents } from "#core/db/schema/index.ts";

/** 根据同一份时间线计算列表和详情的状态。 */
export function presentIncident(row: typeof incidents.$inferSelect): Incident {
  return { ...row, occurredAt: row.occurredAt.getTime(), status: incidentStatus(row.timeline) };
}
