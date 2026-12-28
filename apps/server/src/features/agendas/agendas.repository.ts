/** 议程读写。只有修改一场会议时需要持有行锁。 */
import { eq, asc } from "drizzle-orm";
import type { Executor } from "#core/db/client.ts";
import { agendas } from "#core/db/schema/index.ts";

/** 先列出开会时间较早的议程。 */
export function listAgendas(db: Executor) {
  return db.select().from(agendas).orderBy(asc(agendas.startsAt), asc(agendas.id));
}
/** 返回包含数据库默认值的议程。 */
export async function insertAgenda(db: Executor, data: typeof agendas.$inferInsert) {
  return (await db.insert(agendas).values(data).returning())[0]!;
}
/** 在事务内读取，等前一位成员提交后才返回。 */
export async function lockAgenda(db: Executor, id: string) {
  return (await db.select().from(agendas).where(eq(agendas.id, id)).for("update"))[0];
}
/** 调用方已在同一事务锁定议程。 */
export async function saveAgenda(
  db: Executor,
  id: string,
  data: Pick<typeof agendas.$inferSelect, "items" | "closed">,
) {
  await db
    .update(agendas)
    .set({ items: data.items, closed: data.closed })
    .where(eq(agendas.id, id));
}
