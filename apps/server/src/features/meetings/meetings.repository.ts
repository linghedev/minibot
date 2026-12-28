/** 会议查询。列表不读原文，审核写入时检查版本。 */
import type { MeetingItem, CreateMeeting } from "@minibot/protocol/api";
import { and, desc, eq } from "drizzle-orm";
import type { Executor } from "#core/db/client.ts";
import { meetings } from "#core/db/schema/index.ts";

/** 详情包含原文。 */
export type MeetingRow = typeof meetings.$inferSelect;
/** 最新导入的会议排在最前。 */
export async function listMeetings(db: Executor) {
  const { id, title, createdAt, items } = meetings;
  return db.select({ id, title, createdAt, items }).from(meetings).orderBy(desc(createdAt));
}
/** 不存在时返回空值。 */
export async function findMeeting(db: Executor, id: string) {
  return (await db.select().from(meetings).where(eq(meetings.id, id)))[0];
}
/** 原文和草稿一起写入。 */
export async function insertMeeting(db: Executor, data: CreateMeeting, items: MeetingItem[]) {
  return (
    await db
      .insert(meetings)
      .values({ ...data, items })
      .returning()
  )[0]!;
}
/** 返回空值表示另一位成员已改过这份会议。 */
export async function saveItems(db: Executor, id: string, revision: number, items: MeetingItem[]) {
  return (
    await db
      .update(meetings)
      .set({ items, revision: revision + 1 })
      .where(and(eq(meetings.id, id), eq(meetings.revision, revision)))
      .returning()
  )[0];
}
