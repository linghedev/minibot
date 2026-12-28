/** 发布检查按清单读写。更新时同时核对版本，防止两位成员的操作互相覆盖。 */
import { and, desc, eq } from "drizzle-orm";
import type { Db } from "#core/db/client.ts";
import { releaseChecks as checks } from "#core/db/schema/index.ts";

/** 最新创建的排在前面。 */
export function listChecks(db: Db) {
  return db.select().from(checks).orderBy(desc(checks.createdAt));
}
/** 不存在时返回空值。 */
export async function findCheck(db: Db, id: string) {
  return (await db.select().from(checks).where(eq(checks.id, id)))[0];
}
/** 版本和创建时间由数据库填写。 */
export async function insertCheck(db: Db, row: typeof checks.$inferInsert) {
  return (await db.insert(checks).values(row).returning())[0]!;
}
/** 读取后有人先保存时返回空值。 */
export async function updateCheck(
  db: Db,
  { id, revision, items, finishedAt }: typeof checks.$inferSelect,
) {
  return (
    await db
      .update(checks)
      .set({ revision: revision + 1, items, finishedAt })
      .where(and(eq(checks.id, id), eq(checks.revision, revision)))
      .returning()
  )[0];
}
