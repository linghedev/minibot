/** 一次性定时发送。进程重启后继续扫描数据库，沿用成员在网页里发消息的派发流程。 */
import type { SendMessageBody, ScheduledMessage } from "@minibot/protocol/api";
import type { Db } from "#core/db/client.ts";
import { AppError } from "#core/errors.ts";
import type { AttachmentsService } from "#features/files/attachments.service.ts";
import type { RunsService } from "./runs.service.ts";
import {
  changeSchedule,
  consumeSchedule,
  dueSchedules,
  failSchedule,
  memberSchedules,
  saveSchedule,
} from "./scheduled.repository.ts";

/** 启动轮询前先完成任务恢复。定时发送不代表本人正在阅读对话。 */
export function createScheduledService(db: Db, runs: RunsService, attachments: AttachmentsService) {
  async function deliver(now = new Date()) {
    for (const row of await dueSchedules(db, now)) {
      try {
        await runs.send(row.chatId, row.memberId, row.body, (tx) => consumeSchedule(tx, row));
      } catch (error) {
        if (!(error instanceof AppError)) console.error("定时发送失败", error);
        await failSchedule(
          db,
          row,
          error instanceof AppError ? error.message : "发送失败，请重新选择时间再试",
        );
      }
    }
  }
  return {
    deliver,
    start() {
      let active = true;
      let timer: ReturnType<typeof setTimeout>;
      async function poll() {
        try {
          await deliver();
        } catch (error) {
          console.error("检查定时消息失败", error);
        }
        if (active) timer = setTimeout(poll, 1000);
      }
      void poll();
      return () => {
        active = false;
        clearTimeout(timer);
      };
    },
    async list(memberId: string): Promise<ScheduledMessage[]> {
      return (await memberSchedules(db, memberId)).map(
        ({ id, chatId, target, body, sendAt, failure }) => ({
          id,
          chatId,
          target,
          body,
          sendAt: sendAt.getTime(),
          failure,
        }),
      );
    },
    async create(memberId: string, chatId: string, body: SendMessageBody, sendAt: number) {
      await attachments.check(body.attachments ?? [], memberId);
      await saveSchedule(db, {
        memberId,
        chatId,
        body: { ...body, clientMessageId: undefined },
        sendAt: new Date(sendAt),
      });
    },
    change: (memberId: string, id: string, sendAt?: number) =>
      changeSchedule(db, memberId, id, sendAt === undefined ? undefined : new Date(sendAt)),
  };
}
