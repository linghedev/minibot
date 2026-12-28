/** 团队常用回复的读写，列名与网页字段一致。 */
import type { CannedReplyBody } from "@minibot/protocol/api";
import { eq } from "drizzle-orm";
import { byBytes, type Executor } from "#core/db/client.ts";
import { cannedReplies as replies } from "#core/db/schema/index.ts";

/** 同名时按编号固定顺序。 */
export async function listReplies(db: Executor) {
  return db.select().from(replies).orderBy(byBytes(replies.title), replies.id);
}
/** 省略编号时新建，指定编号但没有找到时返回空值。 */
export async function saveReply(db: Executor, body: CannedReplyBody, id?: string) {
  const [row] =
    id === undefined
      ? await db.insert(replies).values(body).returning()
      : await db.update(replies).set(body).where(eq(replies.id, id)).returning();
  return row;
}
/** 返回实际删除的记录，已删除时返回空值。 */
export async function deleteReply(db: Executor, id: string) {
  const [row] = await db.delete(replies).where(eq(replies.id, id)).returning();
  return row;
}
