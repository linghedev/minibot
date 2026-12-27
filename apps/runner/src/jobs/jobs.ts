/**
 * 处理 server 发来的 `job`、`steer`、`abort`、`ack`：在本进程里并发执行任务，把事件和结束编号后发回去。
 * 任务的状态记在 `job-state.ts` 的表里，各字段怎么变写在那个文件的开头。
 *
 * 一次任务：准备 Bot 记忆（`machine/memory.ts`），打开会话（`sessions.ts`），做各功能的准备，拼系统提示词（`prompt.ts`），
 * 交给 pi 执行（`pi.ts`）；结束时记忆变了，就写进 `done` 报回 server。每次任务有哪些工具、
 * 开始前要准备什么，都在 `features/features.ts` 里按功能登记。
 */
import { join } from "node:path";
import {
  JOB_RECOVERY_TTL_MS,
  type Abort,
  type Ack,
  type Done,
  type EventMessage,
  type Hello,
  type Job,
  type JobEvent,
  type Steer,
  type Welcome,
} from "@minibot/protocol";
import type { Calls } from "#connection/calls.ts";
import { getMemberSkill } from "#features/skill.ts";
import { receiveAttachments } from "#features/attachments.ts";
import { changedTools, type FeatureContext, jobTools, prepare } from "#features/features.ts";
import { isSafeId } from "#machine/home.ts";
import { confirmMemory, prepareMemory, readMemory } from "#machine/memory.ts";
import { createJobTable, type JobState, type Outgoing, type Steered } from "./job-state.ts";
import { startAgent, type PiResources, type SkillInvocation } from "./pi.ts";
import { buildSystemPrompt } from "./prompt.ts";
import type { Journal, Recovery, SavedJob } from "./recovery.ts";
import { openSession } from "./sessions.ts";

/** `createJobs` 的参数。 */
export type JobsOptions = {
  pi?: PiResources;
  recovery?: Recovery;
  /** server 的地址，不带结尾的 `/`。 */
  serverUrl: string;
  /** 写进系统提示词的机器名，`job.machineName` 没有时用：runner 的 `--name`。 */
  machineName: string;
  /** 把编好号的事件或结束发给 server。连接不可用、或者还没收到 `welcome` 时不发：消息留在发件箱里，重新连上后补发。 */
  send(msg: EventMessage | Done): void;
  /** 请 server 执行一次工具调用（`connection/calls.ts` 的 `request`）。 */
  call: Calls["request"];
};

const interrupted = { status: "failed", error: "runner 被结束，任务中断" } as const;

function cleanup(journal: Journal | undefined, jobId: string, abandon = false) {
  if (!journal) return;
  try {
    if (abandon) journal.abandon();
    else journal.discard();
  } catch (error) {
    console.error(`runner: 清理任务 ${jobId} 的恢复日志失败：${(error as Error).message}`);
  }
}

function confirm(
  jobId: string,
  journal: Journal | undefined,
  botId: string,
  before: string | undefined,
  reported: string | undefined,
) {
  if (reported === undefined) return cleanup(journal, jobId);
  return confirmMemory(botId, before, reported)
    .catch((error: Error) =>
      console.error(`runner: 记下 Bot ${botId} 已同步的记忆失败：${error.message}`),
    )
    .then(() => cleanup(journal, jobId));
}

/**
 * 建好处理任务的几个函数，一个 runner 进程一组。`connection/connection.ts` 收到对应的消息时调用它们。
 * 任务准备和执行中出的错不往外抛，写进 `done` 报给 server。
 */
export function createJobs(options: JobsOptions) {
  const { serverUrl, machineName, send, call } = options;
  const table = createJobTable();
  const pending = options.recovery?.pending ?? new Map<string, SavedJob>();
  const accepted = new Map<string, number>();
  const late = new Set<string>();
  const rejected = new Set<string>();

  function discard(jobId: string, saved: SavedJob) {
    pending.delete(jobId);
    rejected.add(jobId);
    cleanup(saved.journal, jobId);
  }

  function emit(jobId: string, msg: Outgoing) {
    const state = table.get(jobId);
    if (!state) return;
    let full: EventMessage | Done | undefined;
    try {
      full = table.push(jobId, msg);
    } catch (error) {
      const errorText = `任务恢复日志写入失败：${(error as Error).message}`;
      cleanup(state.journal, jobId, true);
      state.journal = undefined;
      state.aborted = true;
      state.run?.abort();
      full = table.push(
        jobId,
        msg.type === "done" ? msg : { type: "done", status: "failed", error: errorText },
      );
      console.error(`runner: ${errorText}`);
    }
    if (full) send(full);
  }

  async function resolveCommand(
    ctx: FeatureContext,
    name?: string,
  ): Promise<SkillInvocation | undefined> {
    if (!name) return;
    const owned = ctx.job.skills.find((skill) => skill.name === name);
    if (owned) {
      const { dir } = await getMemberSkill(ctx, name, owned.owner);
      return { name, file: join(dir, "SKILL.md") };
    }
    // 未命中的简写（例如 /tmp）照常作为文字发送。
    if (options.pi?.skills.some((skill) => skill.name === name)) return { name };
  }

  function context(job: Job): FeatureContext {
    return { job, serverUrl, call: (tool, args, signal) => call(job.jobId, tool, args, signal) };
  }

  async function runJob(job: Job, state: JobState, priorEvents?: readonly JobEvent[]) {
    const busy = table.busy(job.bot.id, job.jobId);
    const memoryAtStart = await prepareMemory(job.bot.id, job.botMemory, busy);
    state.memorySynced = memoryAtStart.synced;
    const session = await openSession(job.bot.id, job.sessionId);
    const ctx = context(job);
    const selected = await resolveCommand(ctx, job.skillCommand);
    const prepared = await prepare(ctx);
    if (state.aborted)
      return emit(
        job.jobId,
        table.exiting ? { type: "done", ...interrupted } : { type: "done", status: "cancelled" },
      );
    const systemPrompt = buildSystemPrompt({
      machineName: job.machineName ?? machineName,
      bot: job.bot,
      teamMemory: job.teamMemory,
      botMemory: memoryAtStart.text,
      skills: job.skills,
    });
    state.run = startAgent({
      pi: options.pi,
      jobId: job.jobId,
      durableDir: state.journal?.dir,
      priorEvents,
      command: selected,
      memberSkills: job.skills.map((s) => s.name),
      serverUrl,
      token: job.token,
      model: job.model,
      ...(job.thinking && { thinking: job.thinking }),
      systemPrompt,
      session,
      tools: jobTools(ctx),
      nextTools: () => changedTools(ctx),
      prompt: prepared.text ? `${job.prompt}\n\n${prepared.text}` : job.prompt,
      images: prepared.images,
      onEvent: (event) => emit(job.jobId, { type: "event", event }),
    });
    for (const { text, images, command } of state.early)
      await state.run.steer(text, images, command);
    const finished = await state.run.done;
    const result = table.exiting ? interrupted : finished;
    // 和下发的主本比：开始时保留了本地没报回的修改时，即使这次没改也要报回。
    const memory = await readMemory(job.bot.id);
    if (memory !== job.botMemory) state.memoryReported = memory;
    emit(job.jobId, {
      type: "done",
      ...result,
      ...(memory !== job.botMemory ? { memory } : {}),
    });
  }

  return {
    /** 还没收到 `ack` 的任务的 id，握手时写进 `hello.running`。 */
    running: (): string[] => table.ids(),

    /** 握手时上报上个进程留下的任务；过期的任务在上报前清理。 */
    recovering(): NonNullable<Hello["recovering"]> {
      const offers: NonNullable<Hello["recovering"]> = [];
      for (const [jobId, saved] of pending) {
        if (Date.now() - saved.lastWrittenAt >= JOB_RECOVERY_TTL_MS) discard(jobId, saved);
        else offers.push({ jobId, seq: saved.messages.length, done: saved.done !== undefined });
      }
      return offers;
    },

    /** 收到 `welcome` 时返回要补发的消息；获准恢复的任务还要等 server 重投 `job`。 */
    welcome(msg: Welcome, offers: NonNullable<Hello["recovering"]>): (EventMessage | Done)[] {
      const rest = table.unacked(msg.acked);
      accepted.clear();
      late.clear();
      const resume = new Set(msg.recovery?.resume);
      const sendLate = new Set(msg.recovery?.late);
      for (const { jobId } of offers) {
        const saved = pending.get(jobId);
        if (!saved) continue;
        if (resume.has(jobId)) accepted.set(jobId, msg.acked[jobId] ?? 0);
        else if (sendLate.has(jobId) && saved.done) {
          late.add(jobId);
          rest.push(saved.done);
        } else discard(jobId, saved);
      }
      return rest;
    },

    /** 收到 `job`：开始准备并执行。同一个任务重复下发时什么都不做。 */
    start(job: Job) {
      if (rejected.has(job.jobId) || table.get(job.jobId)) return;
      const saved = pending.get(job.jobId);
      const received = accepted.get(job.jobId);
      if (saved && received === undefined) return;
      if (saved && (saved.botId !== job.bot.id || saved.sessionId !== job.sessionId)) {
        discard(job.jobId, saved);
        table.add(job, undefined, received);
        return emit(job.jobId, {
          type: "done",
          status: "failed",
          error: "恢复日志与 server 下发的任务不一致",
        });
      }
      const state = table.add(job, saved, received);
      if (!state) return;
      pending.delete(job.jobId);
      if (saved) {
        for (const msg of state.outbox) send(msg);
        if (state.ended) return;
      }
      if (!isSafeId(job.bot.id) || !isSafeId(job.sessionId))
        return emit(job.jobId, {
          type: "done",
          status: "failed",
          error: "Bot 或会话的 id 含有不允许的字符",
        });
      if (table.exiting) return emit(job.jobId, { type: "done", ...interrupted });
      try {
        if (!saved) state.journal = options.recovery?.create(job);
      } catch (error) {
        return emit(job.jobId, { type: "done", status: "failed", error: (error as Error).message });
      }
      const priorEvents = saved?.messages.flatMap((msg) =>
        msg.type === "event" ? [msg.event] : [],
      );
      const journal = state.journal;
      // runJob 内部出错（如数据目录不可写）也要报 done，否则 server 上的任务永远是执行中。
      void runJob(job, state, priorEvents)
        .catch((error: Error) =>
          emit(job.jobId, { type: "done", status: "failed", error: error.message }),
        )
        .finally(() => {
          if (journal !== state.journal) cleanup(journal, job.jobId);
        });
    },

    /**
     * 收到 `steer`：按收到的顺序交给模型，任务还在准备时先记着。不认识的任务（已经收到 `ack`）忽略。
     * 插话带的附件（D7）先下载，说明接在插话后面；`receiveAttachments` 不会抛错，下载失败的写在说明里。
     */
    steer(msg: Steer) {
      const job = table.get(msg.jobId);
      if (!job) return;
      job.steering = job.steering
        .then(async () => {
          let steered: Steered = { text: msg.text, images: [] };
          if (msg.attachments?.length) {
            const extra = await receiveAttachments(
              job.job.bot.id,
              serverUrl,
              job.job.token,
              job.job.model,
              msg.attachments,
              true,
            );
            steered = { text: `${msg.text}\n\n${extra.text}`, images: extra.images };
          }
          try {
            steered.command = await resolveCommand(context(job.job), msg.skillCommand);
          } catch (error) {
            steered.text += "\n\n（取用技能失败：" + (error as Error).message + "，请告知成员。）";
          }
          if (job.run) await job.run.steer(steered.text, steered.images, steered.command);
          else job.early.push(steered);
        })
        .catch((error: Error) => console.error(`runner: 插话失败：${error.message}`));
    },

    /** 收到 `abort`：停止任务；还在准备的，准备完不再交给模型。不认识的任务忽略。 */
    abort(msg: Abort) {
      const job = table.get(msg.jobId);
      if (job) job.aborted = true;
      job?.run?.abort();
    },

    /** 收到 `ack`：server 已经收到这个任务的 `done`，丢掉它；报回过记忆的，把「已同步」记成报回的那一版。 */
    ack(msg: Ack) {
      const job = table.get(msg.jobId);
      if (job?.ended) {
        table.remove(msg.jobId);
        return confirm(msg.jobId, job.journal, job.botId, job.memorySynced, job.memoryReported);
      }
      const saved = pending.get(msg.jobId);
      if (saved?.done && late.delete(msg.jobId)) {
        pending.delete(msg.jobId);
        return confirm(
          msg.jobId,
          saved.journal,
          saved.botId,
          saved.memorySynced,
          saved.done.memory,
        );
      }
    },

    /** 进程收到终止信号：停掉全部执行中的任务，它们结束时上报成失败（见 `job-state.ts` 的 `exiting`）。 */
    stop() {
      table.exiting = true;
      for (const [id, saved] of pending) if (!saved.done) discard(id, saved);
      for (const job of table.all()) {
        if (job.ended) continue;
        job.aborted = true;
        cleanup(job.journal, job.job.jobId, true);
        job.journal = undefined;
        job.run?.abort();
      }
    },
  };
}
