/**
 * 执行中的任务在 server 内存里的那份，和它们写库的队列。由 `app.ts` 建一次，交给消息这一层（取消息）、已读（等写库）和任务的几个部分
 * （派发、流式推送、结束时落库）共用，所以这几处不用互相引用。不碰数据库：写库的活由调用方作为函数排进来。
 *
 * - 执行中的回复以内存里的为准：一次任务从开始到结果写完库都在这里，取消息、推事件时用它盖过数据库里的回复和状态（`message`、`run`）。
 *   写完才从这里删掉。等待写入时正文仍然可见，但不能提前向网页确认成功。
 * - 写库排成一条队列：hub 的回调里不等数据库，同一个任务的几次写入按先后执行。
 *   队列里一条出错只打印，不影响后面的。`settled` 等到当时已经排进去的都执行完。
 */
import type { Job } from "@minibot/protocol";
import type { FileRef, Message, Run } from "@minibot/protocol/api";
import type { RunOrigin } from "#core/db/schema/index.ts";
import type { Hub, JobState } from "#core/hub/hub.ts";
import { presentMessage } from "./messages.presenter.ts";
import type { MessageRow } from "./messages.repository.ts";
import { presentLiveRun, presentRun } from "./runs.presenter.ts";
import type { RunRow } from "./runs.repository.ts";

/**
 * 一次还没落库完的任务。`job` 是 hub 里的那个对象，回复和状态从它身上读；`endedAt` 有值表示已经结束、正等着写库；
 * `flush` 是下一次把写完的段落存库的定时器。
 */
export type LiveRun = {
  id: string;
  messageId: string;
  chatId: string;
  botId: string;
  machineId: string;
  fireId: string | null;
  startedAt: Date;
  job: JobState;
  origin?: RunOrigin;
  /** 由触发消息确定的名单。派发时还要再检查群聊最新设置。 */
  teammates?: Job["teammates"];
  /** 仅在群聊里由成员直接唤醒时开放异步联系，插话混用身份后撤销。 */
  groupCollaboration?: boolean;
  /** 最初唤醒这个 Bot 的消息，插话不会改写这项。 */
  triggerId?: string;
  endedAt?: Date;
  resultUnsaved?: true;
  flush?: NodeJS.Timeout | undefined;
};

/** 执行中的任务和写库的队列，见 `createLiveRuns`。 */
export type LiveRuns = ReturnType<typeof createLiveRuns>;

/**
 * 创建执行中的任务的那份记录。一个 server 进程只建一个（`app.ts`）。
 * @param hub 判断任务所在的机器在不在线（给网页的状态是 `running` 还是 `lost`）
 */
export function createLiveRuns(hub: Hub) {
  const runs = new Map<string, LiveRun>();
  let tail: Promise<void> = Promise.resolve();

  function run(live: LiveRun): Run {
    const result = presentLiveRun(live, hub.isOnline(live.machineId));
    if (live.resultUnsaved) return { ...result, resultUnsaved: true };
    if (
      live.endedAt &&
      runs.get(live.id) === live &&
      (result.status === "succeeded" || result.status === "partial")
    )
      return { ...result, status: "running", endedAt: undefined };
    return result;
  }

  return {
    /** 一次任务还在不在内存里；不在时是 `undefined`。 */
    get: (id: string): LiveRun | undefined => runs.get(id),

    /** 记下一次刚开始的任务。 */
    add(live: LiveRun): void {
      runs.set(live.id, live);
    },

    /** 任务的结果写完库之后删掉它。 */
    remove(id: string): void {
      runs.delete(id);
    },

    /** 内存里的全部任务，含已经结束、正等着写库的。 */
    all: (): IterableIterator<LiveRun> => runs.values(),

    /** 内存里的全部任务的 id。 */
    ids: (): IterableIterator<string> => runs.keys(),

    /** 内存里这次任务在接口里的 `Run`，状态按机器是否在线换算。 */
    run,

    /**
     * 一行消息（和它的任务）在接口里的 `Message`：任务还在内存里时，回复和状态用内存里的，否则用库里的。
     * @param attachments 这条消息的附件（D7），由调用方查好传进来
     */
    message(row: MessageRow, task: RunRow | null, attachments?: FileRef[]): Message {
      const current = task ? runs.get(task.id) : undefined;
      return presentMessage(row, {
        parts: current && [...current.job.parts],
        run: current ? run(current) : task ? presentRun(task) : undefined,
        attachments,
      });
    },

    /** 派发插话和收尾共用顺序。调用方需要处理写入错误，队列本身继续执行。 */
    ordered<T>(work: () => Promise<T>): Promise<T> {
      const result = tail.then(work);
      tail = result.then(
        () => undefined,
        () => undefined,
      );
      return result;
    },

    /**
     * 把一次写库排进队列。队列记录错误后继续，调用方可等待返回的 Promise 判断本次写入是否成功。
     * @param what 这次写的是什么，出错时打印
     */
    enqueue(what: string, work: () => Promise<void>): Promise<void> {
      const result = tail.then(work);
      tail = result.catch((error: unknown) => console.error(`${what}失败：`, error));
      return result;
    },

    /**
     * 等到调用这一刻已经排进队列的写库都执行完。不会失败：队列里某一条出错只打印。
     */
    settled: (): Promise<void> => tail,
  };
}
