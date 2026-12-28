/** 个人提醒由登录成员查看和确认。保留到期记录，离线成员回来时也能收到提醒。 */
import { messageText, type ReminderList } from "@minibot/protocol/api";
import type { Db } from "#core/db/client.ts";
import { AppError } from "#core/errors.ts";
import { reminderRows, saveReminder, removeReminder } from "./reminders.repository.ts";

/** 提醒不写入对话，也不触发共享事件。 */
export function createReminderService(db: Db) {
  return {
    async list(memberId: string): Promise<ReminderList> {
      const rows = await reminderRows(db, memberId);
      return {
        now: Date.now(),
        items: rows.map(({ parts, dueAt, ...target }) => ({
          ...target,
          dueAt: dueAt.getTime(),
          preview: messageText({ parts }).slice(0, 120) || "查看原消息",
        })),
      };
    },
    async set(memberId: string, id: string, dueAt: number) {
      if (!(await saveReminder(db, memberId, id, dueAt)))
        throw new AppError("not-found", "没有这条消息");
    },
    cancel: (memberId: string, id: string) => removeReminder(db, memberId, id),
  };
}
