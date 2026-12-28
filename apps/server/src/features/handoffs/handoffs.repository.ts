/** 交接包按编号和版本查询。列表只读取每份最新版本的标题与署名。 */
import { desc, eq, sql } from "drizzle-orm";
import type { Db } from "#core/db/client.ts";
import { handoffs } from "#core/db/schema/index.ts";

/** 最新发布的交接包排在前面。 */
export function listHandoffs(db: Db) {
  const latest = db
    .selectDistinctOn([handoffs.id], {
      id: handoffs.id,
      version: handoffs.version,
      publisher: handoffs.publisher,
      createdAt: handoffs.createdAt,
      title: sql<string>`${handoffs.content}->>'title'`.as("title"),
    })
    .from(handoffs)
    .orderBy(handoffs.id, desc(handoffs.version))
    .as("latest");
  return db.select().from(latest).orderBy(desc(latest.createdAt));
}
/** 按新到旧返回当前版和上一版。 */
export function latestVersions(db: Db, id: string) {
  return db
    .select()
    .from(handoffs)
    .where(eq(handoffs.id, id))
    .orderBy(desc(handoffs.version))
    .limit(2);
}
/** 另一个成员已抢先发布同一版时返回空数组。 */
export function appendVersion(db: Db, row: typeof handoffs.$inferInsert) {
  return db.insert(handoffs).values(row).onConflictDoNothing().returning();
}
