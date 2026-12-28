/** 所有成员共享日历，指派给 Bot 仅记录负责人，不触发执行。 */
import type { CalendarBody } from "@minibot/protocol/api";
import type { Db } from "#core/db/client.ts";
import { AppError } from "#core/errors.ts";
import { calendarRepository } from "./calendar.repository.ts";

/** 负责人或事项已被移除时，提示调用方刷新。 */
export function createCalendarService(db: Db) {
  const repo = calendarRepository(db);
  return {
    list: repo.list,
    async create(input: CalendarBody) {
      if (!(await repo.hasOwner(input.owner)))
        throw new AppError("invalid", "负责人不存在，请刷新后重新选择");
      return repo.create(input);
    },
    async setDone(id: string, done: boolean) {
      const item = await repo.setDone(id, done);
      if (!item) throw new AppError("not-found", "没有这条日历事项");
      return item;
    },
  };
}
