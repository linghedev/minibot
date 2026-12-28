/** 目标按截止日排列。编辑和删除前锁定目标，权限检查和写入使用同一版本。 */
import { eq } from "drizzle-orm";
import type { GoalBody } from "@minibot/protocol/api";
import type { Db } from "#core/db/client.ts";
import { goals, users } from "#core/db/schema/index.ts";

/** 同一截止日用主键固定顺序。 */
export function listGoals(db: Db) {
  return db.select().from(goals).orderBy(goals.deadline, goals.id);
}
/** 在事务中调用，阻止负责人在写入期间被移除。 */
export async function ownerExists(db: Db, id: string) {
  return (
    (await db.select({ id: users.id }).from(users).where(eq(users.id, id)).for("key share"))
      .length > 0
  );
}
/** 调用方在事务内检查权限。 */
export async function lockGoal(db: Db, id: string) {
  return (await db.select().from(goals).where(eq(goals.id, id)).for("update"))[0];
}
/** 由当前成员创建，版本从一开始。 */
export async function insertGoal(db: Db, creatorId: string, body: GoalBody) {
  return (
    await db
      .insert(goals)
      .values({ ...body, creatorId })
      .returning()
  )[0]!;
}
/** 调用方已锁定记录并核对版本。 */
export async function replaceGoal(db: Db, id: string, body: GoalBody, version: number) {
  return (
    await db
      .update(goals)
      .set({ ...body, version: version + 1 })
      .where(eq(goals.id, id))
      .returning()
  )[0]!;
}
/** 删除目标时同时移除全部结果。 */
export async function deleteGoal(db: Db, id: string) {
  await db.delete(goals).where(eq(goals.id, id));
}
