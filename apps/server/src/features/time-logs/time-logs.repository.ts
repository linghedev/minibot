/** 工时读写。修改和删除在同一条语句中限定记录和成员。 */
import type { Member, TimeLogBody } from "@minibot/protocol/api";
import { and, desc, eq } from "drizzle-orm";
import type { Executor } from "#core/db/client.ts";
import { timeLogs } from "#core/db/schema/index.ts";

/** 同日的记录按填报时间倒序。 */
export async function listLogs(db: Executor) {
  return db
    .select({
      id: timeLogs.id,
      memberId: timeLogs.memberId,
      memberName: timeLogs.memberName,
      date: timeLogs.date,
      item: timeLogs.item,
      minutes: timeLogs.minutes,
      note: timeLogs.note,
    })
    .from(timeLogs)
    .orderBy(desc(timeLogs.date), desc(timeLogs.createdAt));
}
/** 姓名和成员编号取自会话。 */
export async function insertLog(db: Executor, member: Member, body: TimeLogBody) {
  await db.insert(timeLogs).values({ ...body, memberId: member.id, memberName: member.name });
}
/** 不传内容表示删除。没有匹配到本人的记录时返回 false。 */
export async function changeLog(db: Executor, memberId: string, id: string, body?: TimeLogBody) {
  const own = and(eq(timeLogs.memberId, memberId), eq(timeLogs.id, id));
  const rows = body
    ? await db.update(timeLogs).set(body).where(own).returning({ id: timeLogs.id })
    : await db.delete(timeLogs).where(own).returning({ id: timeLogs.id });
  return rows.length > 0;
}
