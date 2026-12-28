/** 值班表在团队时区的午夜交班。修改时重新判断日期和归属，提交后只通知站内页面刷新。 */
import type { OncallChange, OncallRoster } from "@minibot/protocol/api";
import type { Db } from "#core/db/client.ts";
import { AppError } from "#core/errors.ts";
import type { Events } from "#core/ws/events.ts";
import { addShift, listShifts, lockRoster, removeShift, updateShift } from "./oncall.repository.ts";

/** 给站内接口使用的值班操作。 */
export type OncallService = ReturnType<typeof createOncallService>;

function calendar(timezone: string) {
  return {
    timezone,
    today: new Intl.DateTimeFormat("sv-SE", { timeZone: timezone }).format(new Date()),
  };
}

/** 团队共用一张表，同一自然日只能有一人值班。 */
export function createOncallService({
  db,
  events,
  defaultTimezone,
}: {
  db: Db;
  events: Events;
  defaultTimezone: () => Promise<string>;
}) {
  return {
    async list(): Promise<OncallRoster> {
      return { ...calendar(await defaultTimezone()), shifts: await listShifts(db) };
    },
    async change(actor: string, change: OncallChange) {
      const timezone = await defaultTimezone();
      await db.transaction(async (tx) => {
        await lockRoster(tx);
        const { today } = calendar(timezone);
        const shifts = await listShifts(tx);
        if (change.kind === "schedule") {
          const { memberId, start, end } = change;
          if (start < today) throw new AppError("invalid", "只能从今天或未来的日期开始排班");
          const overlap = shifts.find((s) => s.start <= end && s.end >= start);
          if (overlap)
            throw new AppError(
              "conflict",
              `${overlap.start} 至 ${overlap.end} 已安排值班，请换一个日期`,
            );
          return addShift(tx, { memberId, start, end });
        }
        const shift = shifts.find((s) => s.id === change.id);
        if (!shift) throw new AppError("not-found", "班次已取消");
        if (change.kind === "note") {
          if (shift.memberId !== actor || shift.start > today)
            throw new AppError("conflict", "只有值班人能在班次开始后填写交接备注");
          return updateShift(tx, shift.id, { note: change.note });
        }
        if (shift.start <= today) throw new AppError("conflict", "班次已开始，不能改派或取消");
        if (shift.memberId !== change.from)
          throw new AppError("conflict", "班次已改派，请查看最新安排");
        if (change.kind === "cancel") return removeShift(tx, shift.id);
        return updateShift(tx, shift.id, { memberId: change.memberId });
      });
      events.publish({ type: "changed", resource: "oncall" });
    },
  };
}
