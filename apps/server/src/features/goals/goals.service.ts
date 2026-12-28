/** 团队共享目标。创建者和负责人可维护，负责人离队后团队可接手。 */
import type { GoalBody } from "@minibot/protocol/api";
import type { Db } from "#core/db/client.ts";
import { AppError } from "#core/errors.ts";
import type { Events } from "#core/ws/events.ts";
import {
  listGoals,
  ownerExists,
  insertGoal,
  replaceGoal,
  deleteGoal,
  lockGoal,
} from "./goals.repository.ts";

async function editable(db: Db, id: string, member: string) {
  const goal = await lockGoal(db, id);
  if (!goal) throw new AppError("not-found", "目标已删除");
  if (goal.ownerId && goal.ownerId !== member && goal.creatorId !== member)
    throw new AppError("conflict", "只有负责人和创建者可以修改目标");
  return goal;
}
async function checkOwner(db: Db, id: string) {
  if (!(await ownerExists(db, id))) throw new AppError("invalid", "负责人已离开团队，请重新选择");
}
/** 事务提交后通知所有在线页面重取。 */
export function createGoalService(db: Db, events: Events) {
  async function change<T>(write: (tx: Db) => Promise<T>) {
    const result = await db.transaction(write);
    events.publish({ type: "changed", resource: "goals" });
    return result;
  }
  return {
    list: () => listGoals(db),
    create: (member: string, body: GoalBody) =>
      change(async (tx) => {
        await checkOwner(tx, body.ownerId);
        return insertGoal(tx, member, body);
      }),
    edit: (member: string, id: string, body: GoalBody & { version: number }) =>
      change(async (tx) => {
        const goal = await editable(tx, id, member);
        if (goal.version !== body.version)
          throw new AppError("conflict", "目标已更新，请重新打开后编辑");
        await checkOwner(tx, body.ownerId);
        return replaceGoal(tx, id, body, goal.version);
      }),
    remove: (member: string, id: string) =>
      change(async (tx) => {
        await editable(tx, id, member);
        await deleteGoal(tx, id);
      }),
  };
}
