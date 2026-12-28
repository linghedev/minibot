/** 里程碑按目标日期读取，同日的记录按编号排序。 */
import type { MilestoneBody } from "@minibot/protocol/api";
import { eq } from "drizzle-orm";
import { pgErrorCode, type Executor } from "#core/db/client.ts";
import { milestones as table } from "#core/db/schema/index.ts";
import { AppError } from "#core/errors.ts";

/** 同日用主键稳定排序。 */
export function listMilestones(db: Executor) {
  return db.select().from(table).orderBy(table.targetDate, table.id);
}

/** 不传编号时插入，否则整条替换。成员已被移除时由外键拒绝写入。 */
export async function saveMilestone(db: Executor, body: MilestoneBody, id?: string) {
  const query =
    id === undefined
      ? db.insert(table).values(body)
      : db.update(table).set(body).where(eq(table.id, id));
  const [row] = await query.returning().catch((err: unknown) => {
    if (pgErrorCode(err) === "23503") throw new AppError("invalid", "找不到这位负责人，请重新选择");
    throw err;
  });
  return row;
}

/** 没有匹配的记录时返回空值。 */
export async function deleteMilestone(db: Executor, id: string) {
  const [row] = await db.delete(table).where(eq(table.id, id)).returning({ id: table.id });
  return row;
}
