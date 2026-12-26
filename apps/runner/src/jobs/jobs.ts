/**
 * 处理 server 发来的 `job`、`steer`、`abort`、`ack`：在本进程里并发执行任务，把事件和结束编号后发回去。
 * 任务的状态记在 `job-state.ts` 的表里，各字段怎么变写在那个文件的开头。
 *
 * 一次任务：准备 Bot 记忆（`machine/memory.ts`），打开会话（`sessions.ts`），做各功能的准备，拼系统提示词（`prompt.ts`），
 * 交给 pi 执行（`pi.ts`）；结束时记忆变了，就写进 `done` 报回 server。每次任务有哪些工具、
 * 开始前要准备什么，都在 `features/features.ts` 里按功能登记。
 */
import { join } from "node:path";
import type { Abort, Ack, Done, EventMessage, Job, Steer } from "@minibot/protocol";
import type { Calls } from "#connection/calls.ts";
import { getMemberSkill } from "#features/skill.ts";
import { receiveAttachments } from "#features/attachments.ts";
import { changedTools, type FeatureContext, jobTools, prepare } from "#features/features.ts";
import { isSafeId } from "#machine/home.ts";
import { confirmMemory, prepareMemory, readMemory } from "#machine/memory.ts";
import { createJobTable, type JobState, type Outgoing, type Steered } from "./job-state.ts";
import { startAgent, type PiResources, type SkillInvocation } from "./pi.ts";
import { buildSystemPrompt } from "./prompt.ts";
import { openSession } from "./sessions.ts";

/** `createJobs` 的参数。 */
export type JobsOptions = {
  pi?: PiResources;
  /** server 的地址，不带结尾的 `/`。 */
  serverUrl: string;
  /** 写进系统提示词的机器名，`job.machineName` 没有时用：runner 的 `--name`。 */
  machineName: string;
  /** 把编好号的事件或结束发给 server。连接不可用、或者还没收到 `welcome` 时不发：消息留在发件箱里，重新连上后补发。 */
  send(msg: EventMessage | Done): void;
  /** 请 server 执行一次工具调用（`connection/calls.ts` 的 `request`）。 */
  call: Calls["request"];
};

/**
 * 建好处理任务的几个函数，一个 runner 进程一组。`connection/connection.ts` 收到对应的消息时调用它们。
 * 任务准备和执行中出的错不往外抛，写进 `done` 报给 server。
 */
export function createJobs(options: JobsOptions) {
  const { serverUrl, machineName, send, call } = options;
  const table = createJobTable();

  function emit(jobId: string, msg: Outgoing) {
    const full = table.push(jobId, msg);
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

  async function runJob(job: Job, state: JobState) {
    const busy = table.busy(job.bot.id, job.jobId);
    const memoryAtStart = await prepareMemory(job.bot.id, job.botMemory, busy);
    state.memorySynced = memoryAtStart.synced;
    const session = await openSession(job.bot.id, job.sessionId);
    const ctx = context(job);
    const selected = await resolveCommand(ctx, job.skillCommand);
    const prepared = await prepare(ctx);
    if (state.aborted) return emit(job.jobId, { type: "done", status: "cancelled" });
    const systemPrompt = buildSystemPrompt({
      machineName: job.machineName ?? machineName,
      bot: job.bot,
      teamMemory: job.teamMemory,
      botMemory: memoryAtStart.text,
      skills: job.skills,
    });
    state.run = startAgent({
      pi: options.pi,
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
    const result = table.exiting
      ? { status: "failed" as const, error: "runner 被结束，任务中断" }
      : finished;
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

    /** 收到 `welcome` 时调用，返回要补发的消息，见 `job-state.ts` 的 `unacked`。 */
    unacked: (acked: Record<string, number>): (EventMessage | Done)[] => table.unacked(acked),

    /** 收到 `job`：开始准备并执行。同一个任务重复下发时什么都不做。 */
    start(job: Job) {
      const state = table.add(job);
      if (!state) return;
      if (!isSafeId(job.bot.id) || !isSafeId(job.sessionId))
        return emit(job.jobId, {
          type: "done",
          status: "failed",
          error: "Bot 或会话的 id 含有不允许的字符",
        });
      // runJob 内部出错（如数据目录不可写）也要报 done，否则 server 上的任务永远是执行中。
      runJob(job, state).catch((error: Error) =>
        emit(job.jobId, { type: "done", status: "failed", error: error.message }),
      );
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
      const job = table.remove(msg.jobId);
      if (job?.memoryReported !== undefined)
        confirmMemory(job.botId, job.memorySynced, job.memoryReported).catch((error: Error) =>
          console.error(`runner: 记下 Bot ${job.botId} 已同步的记忆失败：${error.message}`),
        );
    },

    /** 进程收到终止信号：停掉全部执行中的任务，它们结束时上报成失败（见 `job-state.ts` 的 `exiting`）。 */
    stop() {
      table.exiting = true;
      for (const job of table.all()) job.run?.abort();
    },
  };
}
