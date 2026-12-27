/**
 * 这台机器上并发执行的任务的状态，集中写在这里（n8n 的 task runner 的 `task-state.ts`）：每个任务一条 `JobState`，
 * 记在 `createJobTable` 建的表里，一个 runner 进程一张，从收到 `job` 起，到收到 `ack` 为止。
 * 处理消息、执行任务的代码在 `jobs.ts`，状态的字段和它们怎么变写在这里。
 *
 * 一个任务的状态按这个顺序变：
 * 1. 收到 `job`：表里加一条（`add`），开始准备（读记忆、打开会话、各功能的准备）。这时还没有 `run`：
 *    收到的插话放进 `early`。停止会记成 `aborted` 并关闭本地能力，准备完发现已经停止的任务不交给模型。
 * 2. 准备好：`run` 是交给 pi 执行的这次任务。`early` 里的插话按顺序交给它，之后的插话直接交给它，停止直接调它的 `abort`。
 * 3. 结束：`done` 放进发件箱后 `ended` 为真，关闭本地能力，之后不再有事件，只等 `ack`。
 * 4. 收到 `ack`：从表里删掉（`remove`），发件箱一起丢掉。
 *
 * 发件箱：每个任务的 `event` 和 `done` 按顺序编号（`seq` 从 1 起），先放进它自己的发件箱再发（`push`）。
 * 连接断开时发不出去的留在里面；重新连上、收到 `welcome` 后，丢掉 server 已经收到的，补发其余的（`unacked`）。
 *
 * 进程收到终止信号后 `exiting` 为真：这时被停掉的任务不是成员点的「停止」，上报成失败并写明原因。
 */
import type { Done, EventMessage, Job, JobEvent } from "@minibot/protocol";
import type { FeatureContext } from "#features/features.ts";
import type { Lifetime } from "#runtime/lifecycle.ts";
import type { AgentRun, SkillInvocation } from "./pi.ts";
import type { Journal, SavedJob } from "./recovery.ts";

/** 一条插话：文字，和一起交给模型的图片（插话带来的图片附件）。 */
export type Steered = {
  messageId?: string | undefined;
  command?: SkillInvocation | undefined;
  text: string;
  images: { mime: string; data: string }[];
};

/** 一个任务在 runner 上的状态。各字段在什么时候变，见本文件开头。 */
export type JobState = {
  botId: string;
  /** 收到的 `job`：插话带附件时要用它的令牌和模型。 */
  job: Job;
  /** 发件箱：已经编号、server 还没确认收到的 `event` 和 `done`。 */
  outbox: (EventMessage | Done)[];
  /** 最后一条放进发件箱的消息的编号。 */
  seq: number;
  /** 已落盘的消息保留到任务收到 `ack`，恢复时 Pi 需要它们判断哪些事件已经生成。 */
  journal?: Journal | undefined;
  /** 本次执行使用的能力和工具上下文，只在进程内保留到开始关闭为止。 */
  local?: { context: FeatureContext; lifetime: Lifetime };
  run?: AgentRun;
  /** 任务还在准备（读会话、记忆）时收到的插话，准备好后再交给 `run`。 */
  early: Steered[];
  /** 插话按收到的顺序交给模型：带附件的要先下载，后面的插话排在它后面。 */
  steering: Promise<void>;
  /** 断线补发会再次带来同一条插话。 */
  inputs: Set<string>;
  aborted: boolean;
  /** 已经发出 `done`，只等 `ack`。 */
  ended: boolean;
  /** 开始时记着的「已同步」的记忆，和 `done` 里报回的记忆：收到 `ack` 时交给 `confirmMemory`。 */
  memorySynced?: string | undefined;
  memoryReported?: string;
};

/** 放进发件箱之前的事件或结束：`jobId` 和 `seq` 由 `push` 填上。 */
export type Outgoing = { type: "event"; event: JobEvent } | Omit<Done, "jobId" | "seq">;

/** 建一张记着这台机器上还没收到 `ack` 的任务的表，一个 runner 进程一张。 */
export function createJobTable() {
  const jobs = new Map<string, JobState>();

  return {
    /** 进程收到了终止信号，正在退出，见本文件开头。 */
    exiting: false,

    /**
     * 收到 `job` 时加一条，这时任务刚开始准备。
     * @returns 新加的这一条；同一个 `jobId` 已经在表里（重复下发）时返回 `undefined`，表不变
     */
    add(job: Job, saved?: SavedJob, received = 0): JobState | undefined {
      if (jobs.has(job.jobId)) return undefined;
      const state: JobState = {
        botId: job.bot.id,
        job,
        outbox: saved?.messages.filter((msg) => msg.seq > received) ?? [],
        seq: saved?.messages.length ?? received,
        journal: saved?.journal,
        early: [],
        steering: Promise.resolve(),
        inputs: new Set(),
        aborted: false,
        ended: saved?.done !== undefined,
        memorySynced: saved?.memorySynced,
        ...(saved?.done?.memory !== undefined && { memoryReported: saved.done.memory }),
      };
      jobs.set(job.jobId, state);
      return state;
    },

    /** 还没收到 `ack` 的一个任务；不在表里时是 `undefined`。 */
    get: (jobId: string): JobState | undefined => jobs.get(jobId),

    /**
     * 收到 `ack`：从表里删掉这个任务。
     * @returns 删掉的那一条；不在表里时是 `undefined`
     */
    remove(jobId: string): JobState | undefined {
      const state = jobs.get(jobId);
      jobs.delete(jobId);
      return state;
    },

    /** 表里的全部任务，按收到 `job` 的顺序。 */
    all: () => jobs.values(),

    /** 表里全部任务的 id，按收到 `job` 的顺序：握手时报给 server 的 `hello.running`。 */
    ids: (): string[] => [...jobs.keys()],

    /** 同一个 Bot 在这台机器上还有没有别的没结束的任务（`jobId` 是要排除的那一个）。 */
    busy: (botId: string, jobId: string): boolean =>
      [...jobs].some(([id, other]) => id !== jobId && other.botId === botId && !other.ended),

    /**
     * 给一个任务的事件或结束编上号，放进它的发件箱；放进的是 `done` 时这个任务算结束。
     * @returns 编好号的消息，由调用方在连接可用时发出；任务不在表里（已经收到 `ack`）时返回 `undefined`，什么都不放
     */
    push(jobId: string, msg: Outgoing): EventMessage | Done | undefined {
      const job = jobs.get(jobId);
      if (!job || job.ended) return undefined;
      const full = { ...msg, jobId, seq: job.seq + 1 } as EventMessage | Done;
      job.journal?.append(full, job.memorySynced);
      job.seq = full.seq;
      if (full.type === "done") job.ended = true;
      job.outbox.push(full);
      return full;
    },

    /**
     * 重新连上、收到 `welcome` 时调用：按 `acked` 丢掉每个任务发件箱里 server 已经收到的。
     * @param acked `welcome.acked`：每个任务 server 已收到的最大 `seq`，没有写的任务算 0
     * @returns 要补发的消息，按收到 `job` 的顺序，同一个任务里按 `seq` 排
     */
    unacked(acked: Record<string, number>): (EventMessage | Done)[] {
      const rest: (EventMessage | Done)[] = [];
      for (const [jobId, job] of jobs) {
        const received = Object.hasOwn(acked, jobId) ? (acked[jobId] ?? 0) : 0;
        job.outbox = job.outbox.filter((m) => m.seq > received);
        for (const msg of job.outbox) rest.push(msg);
      }
      return rest;
    },
  };
}
