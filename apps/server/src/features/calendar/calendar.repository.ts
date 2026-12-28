/** 团队共享日历的读写，保留已完成事项供回看。 */
import type { CalendarBody } from "@minibot/protocol/api";
import { eq } from "drizzle-orm";
import type { Db } from "#core/db/client.ts";
import { calendarRecords, bots, users } from "#core/db/schema/index.ts";

/** 查询负责人时只取标识，不读取账号凭证。 */
export function calendarRepository(db: Db) {
  return {
    list: () => db.select().from(calendarRecords).orderBy(calendarRecords.day, calendarRecords.id),
    async hasOwner(owner: string) {
      const table = owner.startsWith("bot:") ? bots : users;
      const id = owner.slice(owner.indexOf(":") + 1);
      return (await db.select({ id: table.id }).from(table).where(eq(table.id, id))).length > 0;
    },
    async create(input: CalendarBody) {
      return (await db.insert(calendarRecords).values(input).returning())[0]!;
    },
    async setDone(id: string, done: boolean) {
      return (
        await db.update(calendarRecords).set({ done }).where(eq(calendarRecords.id, id)).returning()
      )[0];
    },
  };
}
