/** 事故按发生时间倒序读取。追加记录的读写必须在同一事务内。 */
import type { CreateIncident, IncidentEntry } from "@minibot/protocol/api";
import { desc, eq } from "drizzle-orm";
import type { Executor } from "#core/db/client.ts";
import { incidents, users } from "#core/db/schema/index.ts";

/** 同一时刻发生的事故按编号固定顺序。 */
export function listIncidents(db: Executor) {
  return db.select().from(incidents).orderBy(desc(incidents.occurredAt), desc(incidents.id));
}
/** 成员已移除时不创建事故。 */
export async function insertIncident(db: Executor, body: CreateIncident) {
  const [owner] = await db
    .select({ name: users.name })
    .from(users)
    .where(eq(users.id, body.ownerId));
  if (!owner) return undefined;
  const [row] = await db
    .insert(incidents)
    .values({ ...body, owner: owner.name, occurredAt: new Date(body.occurredAt) })
    .returning();
  return row;
}
/** 等并发写入提交后再读取最新时间线。 */
export async function lockIncident(db: Executor, id: string) {
  const [row] = await db.select().from(incidents).where(eq(incidents.id, id)).for("update");
  return row;
}
/** 调用方已锁定事故。 */
export async function saveTimeline(db: Executor, id: string, timeline: IncidentEntry[]) {
  await db.update(incidents).set({ timeline }).where(eq(incidents.id, id));
}
