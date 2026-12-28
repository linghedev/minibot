/** 回顾的存取。整理和确认需要先锁住同一轮回顾，避免覆盖并发提交。 */
import type { Member, NewRetro, Retro } from "@minibot/protocol/api";
import { eq, desc } from "drizzle-orm";
import type { Executor } from "#core/db/client.ts";
import { retros, users } from "#core/db/schema/index.ts";

/** 新发起的回顾排在前面。 */
export function list(db: Executor) {
  return db.select().from(retros).orderBy(desc(retros.createdAt));
}
/** 记录主持人当时的姓名。 */
export async function insert(db: Executor, member: Member, body: NewRetro) {
  const [row] = await db
    .insert(retros)
    .values({ ...body, hostId: member.id, hostName: member.name })
    .returning();
  return row!;
}
/** 只能在修改事务内调用，行锁持续到事务结束。 */
export async function lock(db: Executor, id: string) {
  return (await db.select().from(retros).where(eq(retros.id, id)).for("update"))[0];
}
/** 负责人必须是仍在团队的成员。 */
export async function owner(db: Executor, id: string) {
  return (
    await db.select({ id: users.id, name: users.name }).from(users).where(eq(users.id, id))
  )[0];
}
/** 调用方持有行锁，每次写入递增版本。 */
export async function save(db: Executor, { id, entries, published, version }: Retro) {
  const [row] = await db
    .update(retros)
    .set({ entries, published, version: version + 1 })
    .where(eq(retros.id, id))
    .returning();
  return row!;
}
