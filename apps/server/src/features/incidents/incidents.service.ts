/** 事故登记、恢复和复盘。事务提交后才通知团队刷新。 */
import { randomUUID } from "node:crypto";
import type { CreateIncident, IncidentAction } from "@minibot/protocol/api";
import type { Db } from "#core/db/client.ts";
import { AppError } from "#core/errors.ts";
import type { Events } from "#core/ws/events.ts";
import { presentIncident } from "./incidents.presenter.ts";
import {
  insertIncident,
  listIncidents,
  lockIncident,
  saveTimeline,
} from "./incidents.repository.ts";

/** 事故对全体成员可见，复盘后保留只读历史。 */
export function createIncidentsService({ db, events }: { db: Db; events: Events }) {
  function changed() {
    events.publish({ type: "changed", resource: "incidents" });
  }
  return {
    async list() {
      return (await listIncidents(db)).map(presentIncident);
    },
    async create(body: CreateIncident) {
      const row = await insertIncident(db, body);
      if (!row) throw new AppError("invalid", "请重新选择团队中的负责人");
      changed();
      return presentIncident(row);
    },
    async append(id: string, action: IncidentAction, author: string) {
      const result = await db.transaction(async (tx) => {
        const row = await lockIncident(tx, id);
        if (!row) throw new AppError("not-found", "找不到这条事故");
        const { status } = presentIncident(row);
        if (status === "reviewed") throw new AppError("conflict", "事故已复盘，不能再修改");
        if (action.kind === "recover" && status !== "active")
          throw new AppError("conflict", "事故已恢复");
        if (action.kind === "review" && status !== "recovered")
          throw new AppError("conflict", "请先标记已恢复");
        const timeline = [...row.timeline, { ...action, id: randomUUID(), at: Date.now(), author }];
        await saveTimeline(tx, id, timeline);
        return presentIncident({ ...row, timeline });
      });
      changed();
      return result;
    },
  };
}
