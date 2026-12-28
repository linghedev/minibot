/** 值班表的读写。排班前先锁住写入，保证两个并发请求不能同时占用空档。 */
import { eq, sql } from "drizzle-orm";
import { type Executor, pgErrorCode } from "#core/db/client.ts";
import { oncallShifts } from "#core/db/schema/index.ts";
import { AppError } from "#core/errors.ts";

/** 只在写事务内调用，普通读取不受影响。 */
export async function lockRoster(db: Executor) {
  await db.execute(sql`lock table ${oncallShifts} in share row exclusive mode`);
}
/** 顺序同时决定班次之间的交接关系。 */
export async function listShifts(db: Executor) {
  return db.select().from(oncallShifts).orderBy(oncallShifts.start);
}
function rejected(error: unknown): never {
  if (pgErrorCode(error) === "23503") throw new AppError("not-found", "没有这位成员");
  throw error;
}
/** 只写排班信息，交接备注初始为空。 */
export async function addShift(
  db: Executor,
  values: { start: string; end: string; memberId: string },
) {
  await db.insert(oncallShifts).values(values).catch(rejected);
}
/** 改派和交接分别只更新一个字段。 */
export async function updateShift(
  db: Executor,
  id: string,
  values: { memberId: string } | { note: string },
) {
  await db.update(oncallShifts).set(values).where(eq(oncallShifts.id, id)).catch(rejected);
}
/** 取消后释放整个日期范围。 */
export async function removeShift(db: Executor, id: string) {
  await db.delete(oncallShifts).where(eq(oncallShifts.id, id));
}
