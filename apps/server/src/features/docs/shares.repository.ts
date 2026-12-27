/**
 * 分享入口按高熵随机串的摘要索引。撤销只影响对应的一条授权，团队其余链接仍有效。
 */
import { and, desc, eq, isNull } from "drizzle-orm";
import type { Executor } from "#core/db/client.ts";
import { docShares as s } from "#core/db/schema/index.ts";

/** 原始口令和链接令牌均不保存在此记录。 */
export type ShareRecord = typeof s.$inferSelect;

/** 外部读取和团队管理各用不同的查找条件。 */
export const shareRepo = {
  async create(db: Executor, row: typeof s.$inferInsert) {
    return (await db.insert(s).values(row).returning())[0]!;
  },
  async find(db: Executor, hash: string, lock = false) {
    const query = db.select().from(s).where(eq(s.tokenHash, hash));
    return (await (lock ? query.for("share") : query))[0];
  },
  async list(db: Executor, id: string) {
    return db.select().from(s).where(eq(s.docId, id)).orderBy(desc(s.createdAt));
  },
  async revoke(db: Executor, docId: string, id: string) {
    return (
      await db
        .update(s)
        .set({ revokedAt: new Date() })
        .where(and(eq(s.docId, docId), eq(s.id, id), isNull(s.revokedAt)))
        .returning()
    )[0];
  },
};
