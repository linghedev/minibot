/** 站会使用团队默认时区。只有今天可以写，保存完成后通知全队重取。 */
import type { Member, StandupBody, StandupDay } from "@minibot/protocol/api";
import type { Db } from "#core/db/client.ts";
import { AppError } from "#core/errors.ts";
import type { Events } from "#core/ws/events.ts";
import { listEntries, saveEntry } from "./standups.repository.ts";

/** 每次请求重新读时区，团队修改设置后立即生效。 */
export function createStandupsService({
  db,
  events,
  defaultTimezone,
  now,
}: {
  db: Db;
  events: Events;
  defaultTimezone: () => Promise<string>;
  now: () => number;
}) {
  async function calendar() {
    const timezone = await defaultTimezone();
    const currentDay = new Intl.DateTimeFormat("sv-SE", { timeZone: timezone }).format(now());
    return { timezone, currentDay };
  }
  return {
    async read(date?: string): Promise<StandupDay> {
      const { currentDay, timezone } = await calendar();
      const day = date ?? currentDay;
      if (day > currentDay) throw new AppError("invalid", "只能查看今天和以前的站会");
      return { day, currentDay, timezone, entries: await listEntries(db, day) };
    },
    async submit(member: Member, body: StandupBody) {
      if (body.day !== (await calendar()).currentDay)
        throw new AppError("conflict", "只能提交今天的站会，请刷新后重试");
      await saveEntry(db, { ...body, memberId: member.id, name: member.name });
      events.publish({ type: "changed", resource: "standups" });
    },
  };
}

/** 供已登录成员的路由调用。 */
export type StandupsService = ReturnType<typeof createStandupsService>;
