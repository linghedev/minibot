/**
 * 任务结束时落库：把回复和任务的状态、用量写进 `messages` 和 `runs` 表，写完从内存里删掉，再通知 `onEnded` 登记的监听函数。
 * 由流式推送那边（`streaming.service.ts`）在任务结束时排进写库队列（`live-runs.ts`）执行，所以和执行中的定时保存按先后来。
 *
 * 最终事务失败时单独写入结束状态和记录不完整的标记。不能根据先前保存的片段判断任务已经完成。
 * Bot 或机器已经被删时这两行可能都不在了（级联删除），更新不到任何行，不算出错；监听函数照样收到通知。
 */
import type { RunStatus } from "@minibot/protocol/api";
import { type Db, pgErrorCode } from "#core/db/client.ts";
import type { LiveRun, LiveRuns } from "./live-runs.ts";
import { updateMessageParts } from "./messages.repository.ts";
import { finishRun, finishUnsavedRun, type RunEnding } from "./runs.repository.ts";

/** 一次已经结束并且写完库的任务，`onEnded` 的监听函数收到它。 */
export type EndedRun = {
  id: string;
  chatId: string;
  botId: string;
  messageId: string;
  fireId?: string;
  status: Exclude<RunStatus, "running" | "lost">;
};

/**
 * 创建任务结束时落库这一部分。由 `runs.service.ts` 建一次。
 * @param deps `live` 是执行中的任务，写完库之后从里面删掉
 */
export function createRunFinish(deps: {
  db: Db;
  live: LiveRuns;
  routing: typeof import("#features/im/delivery.service.ts").routing;
}) {
  const { db, live } = deps;
  const listeners: ((run: EndedRun) => void)[] = [];

  return {
    /**
     * 把一次已经结束的任务（`run.endedAt` 有值）的回复和状态写库，从内存里删掉，通知监听函数。在写库队列里调用。
     * @throws 只写状态的那一次也失败时抛出（队列会打印）；这时它已经从内存里删掉了，不再通知监听函数
     */
    async save(run: LiveRun): Promise<void> {
      const { job } = run;
      const ending: RunEnding = {
        status: job.status,
        error: job.error === undefined ? null : job.error.replaceAll("\0", ""),
        endedAt: run.endedAt,
        samples: job.samples ?? null,
        inputTokens: job.usage.input,
        outputTokens: job.usage.output,
        cacheReadTokens: job.usage.cacheRead,
        cacheWriteTokens: job.usage.cacheWrite,
      };
      try {
        await db.transaction(async (tx) => {
          await updateMessageParts(tx, run.messageId, job.parts);
          await finishRun(tx, run.id, ending);
          await deps.routing.finish(tx, run.id, run.messageId, job.parts, job.status);
        });
      } catch (error) {
        // 驱动的异常里可能包含回复全文，日志只记录任务编号和错误码。
        console.error(
          `未能确认任务 ${run.id} 的最终写入`,
          pgErrorCode(error) ?? "未收到数据库错误码",
        );
        const status = job.status === "cancelled" ? "cancelled" : "failed";
        let saved = false;
        try {
          const existing = await finishUnsavedRun(db, run.id, {
            ...ending,
            status,
            error: ending.error || "未能保存完整的回复，请核对已经执行的操作",
          });
          if (existing && existing.status !== "running") {
            job.status = ending.status = existing.status;
            saved = !existing.resultUnsaved;
          }
        } finally {
          // 没存下来的步骤也可能已经生效。连失败标记也写不进去时，仍须阻止网页报成功。
          if (!saved) {
            run.resultUnsaved = true;
            job.status = ending.status = status;
          }
        }
      } finally {
        live.remove(run.id);
      }
      if (!ending.status || ending.status === "running") return;
      const done: EndedRun = {
        id: run.id,
        chatId: run.chatId,
        botId: run.botId,
        messageId: run.messageId,
        ...(run.fireId !== null && { fireId: run.fireId }),
        status: ending.status,
      };
      for (const listener of listeners)
        try {
          listener(done);
        } catch (error) {
          console.error("任务结束的监听函数出错：", error);
        }
    },

    /**
     * 登记一个监听函数：经 `dispatch` 开出来的任务结束、结果写完库之后调用一次。例行任务用它更新「上一次触发的结果」。
     * 监听函数抛的错只打印。Bot 或机器被删掉而结束的任务也会通知，这时库里可能已经没有这个任务了。
     */
    onEnded(listener: (run: EndedRun) => void): void {
      listeners.push(listener);
    },
  };
}
