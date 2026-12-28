/** 议程接口统一使用毫秒时间戳。 */
import type { Agenda } from "@minibot/protocol/api";
import type { agendas } from "#core/db/schema/index.ts";

/** 由浏览器按参会人的本地时区展示会议时间。 */
export function presentAgenda(row: typeof agendas.$inferSelect): Agenda {
  return { ...row, startsAt: row.startsAt.getTime() };
}
