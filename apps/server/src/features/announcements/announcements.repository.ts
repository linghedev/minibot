/** 公告与回执的读写。编辑、归档和确认在同一条公告上串行执行。 */
import { eq, desc, asc } from "drizzle-orm";
import type { Executor } from "#core/db/client.ts";
import { announcements, announcementReads, users } from "#core/db/schema/index.ts";

/** 小团队一次取全体成员与回执，避免逐条查询。 */
export async function listAnnouncements(db: Executor) {
  const [posts, members, reads] = await Promise.all([
    db
      .select()
      .from(announcements)
      .orderBy(desc(announcements.pinned), desc(announcements.createdAt)),
    db.select({ id: users.id, name: users.name }).from(users).orderBy(asc(users.createdAt)),
    db.select().from(announcementReads),
  ]);
  return { posts, members, reads };
}

/** 编号和发布时间由数据库层生成。 */
export async function insertAnnouncement(db: Executor, values: typeof announcements.$inferInsert) {
  await db.insert(announcements).values(values);
}

/** 调用方在事务结束前持有行锁。 */
export async function lockAnnouncement(db: Executor, id: string) {
  const [row] = await db.select().from(announcements).where(eq(announcements.id, id)).for("update");
  return row;
}

/** 只在持有公告行锁时更新。 */
export async function updateAnnouncement(
  db: Executor,
  id: string,
  values: Partial<typeof announcements.$inferInsert>,
) {
  await db.update(announcements).set(values).where(eq(announcements.id, id));
}

/** 重复确认同一版本不会产生多条回执。 */
export async function recordRead(
  db: Executor,
  announcementId: string,
  userId: string,
  version: number,
) {
  await db
    .insert(announcementReads)
    .values({ announcementId, userId, version })
    .onConflictDoUpdate({
      target: [announcementReads.announcementId, announcementReads.userId],
      set: { version },
    });
}
