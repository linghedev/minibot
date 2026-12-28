/** 所有登录成员共用同一份列表，写入成功后通知各端重新读取。 */
import type { Milestone, MilestoneBody } from "@minibot/protocol/api";
import type { Db } from "#core/db/client.ts";
import { AppError } from "#core/errors.ts";
import type { Events } from "#core/ws/events.ts";
import { listMilestones, saveMilestone, deleteMilestone } from "./milestones.repository.ts";

/** 找不到被修改或删除的记录时不广播。 */
export function createMilestonesService({ db, events }: { db: Db; events: Events }) {
  function changed<T>(row: T | undefined) {
    if (!row) throw new AppError("not-found", "没有这个里程碑");
    events.publish({ type: "changed", resource: "milestones" });
    return row;
  }
  return {
    async list(): Promise<Milestone[]> {
      return listMilestones(db);
    },
    async save(body: MilestoneBody, id?: string): Promise<Milestone> {
      return changed(await saveMilestone(db, body, id));
    },
    async remove(id: string) {
      changed(await deleteMilestone(db, id));
    },
  };
}
/** 登录后的团队里程碑接口使用。 */
export type MilestonesService = ReturnType<typeof createMilestonesService>;
