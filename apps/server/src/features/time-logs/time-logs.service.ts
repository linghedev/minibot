/** 团队共享工时，仅写入成功后通知在线成员刷新列表。 */
import type { Member, TimeLogBody, TimeLog } from "@minibot/protocol/api";
import type { Db } from "#core/db/client.ts";
import type { Events } from "#core/ws/events.ts";
import { AppError } from "#core/errors.ts";
import { listLogs, insertLog, changeLog } from "./time-logs.repository.ts";
/** 其他成员的记录和已经删除的记录都不能修改。 */
export function createTimeLogService(db: Db, events: Events) {
  function changed() {
    events.publish({ type: "changed", resource: "time-logs" });
    return { ok: true } as const;
  }
  return {
    list: (): Promise<TimeLog[]> => listLogs(db),
    async add(member: Member, body: TimeLogBody) {
      await insertLog(db, member, body);
      return changed();
    },
    async change(memberId: string, id: string, body?: TimeLogBody) {
      if (!(await changeLog(db, memberId, id, body)))
        throw new AppError("not-found", "找不到你填写的这条工时");
      return changed();
    },
  };
}
