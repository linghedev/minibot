/**
 * 任务结束时落库：把回复和任务的状态、用量写进 `messages` 和 `runs` 表，写完从内存里删掉，再通知 `onEnded` 登记的监听函数。
 * 由流式推送那边（`streaming.service.ts`）在任务结束时排进写库队列（`live-runs.ts`）执行，所以和执行中的定时保存按先后来。
 *
 * 结束时那一次写失败的话，退一步只写任务状态，不让它在库里一直是 `running`。
 * Bot 或机器已经被删时这两行可能都不在了（级联删除），更新不到任何行，不算出错；监听函数照样收到通知。
 */
import { finishRewrite } from "#features/im/drafts.service.ts";
import type { RunStatus } from "@minibot/protocol/api";
import type { Db } from "#core/db/client.ts";
import type { LiveRun, LiveRuns } from "./live-runs.ts";
import { recordMentions } from "./inbox.repository.ts";
import { updateMessageParts } from "./messages.repository.ts";
import { finishRun, type RunEnding } from "./runs.repository.ts";

/** 一次已经结束并且写完库的任务，`onEnded` 的监听函数收到它。 */
export type EndedRun = {
  workflow?: true;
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
          await recordMentions(
            tx,
            run.messageId,
            job.parts.flatMap((p) => (p.kind === "text" ? [p.text] : [])).join("\n"),
          );
          await finishRun(tx, run.id, ending);
          if (job.sessionId.startsWith("rewrite-")) {
            const text = job.parts
              .slice(job.parts.findLastIndex((p) => p.kind === "tool") + 1)
              .flatMap((p) => (p.kind === "text" ? [p.text] : []))
              .join("\n")
              .trim();
            await finishRewrite(tx, job.sessionId, job.status === "succeeded" ? text : undefined);
          }
          await deps.routing.finish(tx, run.id, run.messageId, job.parts, job.status);
        });
      } catch (error) {
        console.error(`保存任务 ${run.id} 的回复失败，只保存它的状态：`, error);
        await finishRun(db, run.id, ending);
      } finally {
        live.remove(run.id);
      }
      if (job.status === "running") return;
      const done: EndedRun = {
        ...(run.workflow && { workflow: true }),
        id: run.id,
        chatId: run.chatId,
        botId: run.botId,
        messageId: run.messageId,
        ...(run.fireId !== null && { fireId: run.fireId }),
        status: job.status,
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
