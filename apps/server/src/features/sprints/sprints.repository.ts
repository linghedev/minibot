/** 迭代与事项的读写。一次联查取得同一时刻的计划与进度。 */
import { desc, eq } from "drizzle-orm";
import type { SprintInput, SprintItemInput, SprintStatusChange } from "@minibot/protocol/api";
import { type Executor, pgErrorCode, pgConstraint } from "#core/db/client.ts";
import { sprints, sprintItems } from "#core/db/schema/index.ts";
import { AppError } from "#core/errors.ts";

/** 最近开始的排前面，空迭代也返回一行。 */
export function listPlans(db: Executor) {
  return db
    .select({
      plan: {
        id: sprints.id,
        name: sprints.name,
        start: sprints.start,
        end: sprints.end,
        goal: sprints.goal,
      },
      item: {
        id: sprintItems.id,
        sprintId: sprintItems.sprintId,
        title: sprintItems.title,
        ownerId: sprintItems.ownerId,
        hours: sprintItems.hours,
        status: sprintItems.status,
      },
    })
    .from(sprints)
    .leftJoin(sprintItems, eq(sprints.id, sprintItems.sprintId))
    .orderBy(desc(sprints.start), desc(sprints.createdAt), sprintItems.createdAt);
}
/** 返回页面要选中的迭代编号。 */
export async function insertPlan(db: Executor, input: SprintInput) {
  const [plan] = await db.insert(sprints).values(input).returning({ id: sprints.id });
  return plan!;
}
/** 负责人在提交前离开团队时提示重新选择。 */
export async function addItem(db: Executor, input: SprintItemInput) {
  try {
    await db.insert(sprintItems).values(input);
  } catch (error) {
    if (pgErrorCode(error) !== "23503") throw error;
    throw new AppError(
      "not-found",
      pgConstraint(error)?.includes("owner_id") ? "负责人已不在团队中" : "找不到迭代",
    );
  }
}
/** 找不到事项时返回 false。 */
export async function changeStatus(db: Executor, { id, status }: SprintStatusChange) {
  const rows = await db
    .update(sprintItems)
    .set({ status })
    .where(eq(sprintItems.id, id))
    .returning({ id: sprintItems.id });
  return rows.length > 0;
}
