/** 站会按日期读取，成员更新时沿用同一个主键。 */
import { eq } from "drizzle-orm";
import type { Executor } from "#core/db/client.ts";
import { standups } from "#core/db/schema/index.ts";

/** 保持成员顺序稳定，其他人编辑时列表不会跳动。 */
export async function listEntries(db: Executor, day: string) {
  const { memberId, name, yesterday, today, blockers } = standups;
  return db
    .select({ memberId, name, yesterday, today, blockers })
    .from(standups)
    .where(eq(standups.day, day))
    .orderBy(memberId);
}

/** 同一成员在多个页面同时提交也只保留一份。 */
export async function saveEntry(db: Executor, entry: typeof standups.$inferInsert) {
  const { day, memberId, ...changes } = entry;
  await db
    .insert(standups)
    .values({ day, memberId, ...changes })
    .onConflictDoUpdate({ target: [standups.day, standups.memberId], set: changes });
}
