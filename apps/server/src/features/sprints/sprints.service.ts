/** 团队迭代共用一份计划，每次写入成功后通知在线成员刷新。 */
import type {
  Sprint,
  SprintInput,
  SprintItemInput,
  SprintStatusChange,
} from "@minibot/protocol/api";
import type { Db } from "#core/db/client.ts";
import type { Events } from "#core/ws/events.ts";
import { AppError } from "#core/errors.ts";
import { listPlans, insertPlan, addItem, changeStatus } from "./sprints.repository.ts";

/** 迭代按开始日期倒序返回，保留没有事项的计划。 */
export function createSprintsService(db: Db, events: Events) {
  const changed = () => events.publish({ type: "changed", resource: "sprints" });
  return {
    async list() {
      const plans = new Map<string, Sprint>();
      for (const { plan, item } of await listPlans(db)) {
        const sprint: Sprint = plans.get(plan.id) ?? { ...plan, items: [] };
        if (item) sprint.items.push(item);
        plans.set(plan.id, sprint);
      }
      return [...plans.values()];
    },
    async create(input: SprintInput) {
      const plan = await insertPlan(db, input);
      changed();
      return plan;
    },
    async add(input: SprintItemInput) {
      await addItem(db, input);
      changed();
    },
    async update(input: SprintStatusChange) {
      if (!(await changeStatus(db, input))) throw new AppError("not-found", "找不到计划事项");
      changed();
    },
  };
}
