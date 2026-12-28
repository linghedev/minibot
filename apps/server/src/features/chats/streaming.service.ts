/**
 * 执行中的回复和流式推送：往 hub 上登记回调，把 hub 报上来的回复变化推给网页（`part.delta`、`part`），任务结束时补上失败的原因、
 * 发 `run` 和 `changed` 事件，并把结果排进写库队列（`finish.service.ts` 落库）；机器断开、连上时重发它上面任务的 `run` 事件。
 * 只管经 `dispatch` 开出来、记在 `live-runs.ts` 里的任务，直接调用 `hub.startJob` 开的任务不过问。
 *
 * - 执行中每隔 `FLUSH_MS` 把写完的段落存一次库（文字增量不存），为的是 server 异常退出后还留着已经输出的部分；任务结束时再整份写一次。
 * - 失联（PRD 6.5）不落库：任务在库里和 hub 里都还是 `running`，只是给网页的状态按机器是否在线换成 `lost`；
 *   机器断开、连上时各发一次 `run` 事件。
 * - 任务失败时在回复最后加一段 `notice` 写明原因：接口里的 `Run` 没有错误信息这个字段，原因只有放在回复里网页才看得到。
 */
import type { Part } from "@minibot/protocol/api";
import type { Db } from "#core/db/client.ts";
import { type Hub, type JobState, type PartChange, storable } from "#core/hub/hub.ts";
import type { Events } from "#core/ws/events.ts";
import type { LiveRun, LiveRuns } from "./live-runs.ts";
import { markInput } from "./history.repository.ts";
import { updateMessageParts } from "./messages.repository.ts";

// 执行中的回复每隔这么久存一次库。
const FLUSH_MS = 2000;
const quote = (s: string) => s.replace(/\s+/g, " ").replace(/([\\`*_{}[\]<>#|!~])/g, "\\$1");

// 要入库的回复：末尾那段还没写完的文字不算。
const settledParts = (job: JobState) => (job.partial ? job.parts.slice(0, -1) : [...job.parts]);

/**
 * 创建执行中的回复和流式推送这一部分，并往 `hub` 上登记回调。由 `runs.service.ts` 建一次。
 * @param deps `events` 发 `part.delta`、`part`、`run`、`changed` 事件；`finish` 把结束了的任务落库（在写库队列里调用）
 */
export function createRunStreaming(deps: {
  db: Db;
  hub: Hub;
  events: Events;
  live: LiveRuns;
  finish: (run: LiveRun) => Promise<void>;
}) {
  const { db, hub, events, live } = deps;

  const publishRun = (run: LiveRun) =>
    events.publish({
      type: "run",
      chatId: run.chatId,
      messageId: run.messageId,
      botId: run.botId,
      run: live.run(run),
    });

  function onPart(job: JobState, change: PartChange) {
    const run = live.get(job.id);
    if (!run) return;
    const at = { chatId: run.chatId, messageId: run.messageId, index: change.index };
    if ("delta" in change) return events.publish({ type: "part.delta", ...at, text: change.delta });
    events.publish({ type: "part", ...at, part: change.part });
    if (run.flush) return;
    run.flush = setTimeout(() => {
      run.flush = undefined;
      live.enqueue(`保存任务 ${run.id} 执行中的回复`, async () => {
        // 排到的时候任务已经结束的话，结束时那一次会写最终内容，这里不用再写。
        if (run.endedAt) return;
        await updateMessageParts(db, run.messageId, settledParts(job));
      });
    }, FLUSH_MS);
    // 只剩这个定时器时不拦着进程退出。
    run.flush.unref();
  }

  function onJobEnd(job: JobState) {
    const run = live.get(job.id);
    if (!run || run.endedAt) return;
    clearTimeout(run.flush);
    run.endedAt = new Date();
    if (
      job.status === "succeeded" &&
      run.sources?.length &&
      job.parts.some((p) => p.kind === "text" && p.text.trim())
    ) {
      const lines = run.sources.map(
        ({ name, position, content }) => `- ${quote(name)} · 片段 ${position}\n  ${quote(content)}`,
      );
      const part: Part = { kind: "text", text: `\n\n**知识库检索出处**\n\n${lines.join("\n")}` };
      job.parts.push(part);
      events.publish({
        type: "part",
        chatId: run.chatId,
        messageId: run.messageId,
        index: job.parts.length - 1,
        part,
      });
    }
    if (job.status === "failed" || job.status === "partial") {
      const part: Part = {
        kind: "notice",
        text:
          job.status === "partial"
            ? storable(job.error || "回答未完成。")
            : storable(job.error ? `任务失败：${job.error}` : "任务失败。"),
      };
      job.parts.push(part);
      events.publish({
        type: "part",
        chatId: run.chatId,
        messageId: run.messageId,
        index: job.parts.length - 1,
        part,
      });
    }
    publishRun(run);
    events.publish({ type: "changed", resource: "machines" });
    if (!hub.running().some((other) => other.botId === run.botId))
      events.publish({ type: "changed", resource: "bots" });
    live.enqueue(`保存任务 ${run.id} 的结果`, () => deps.finish(run));
  }

  // 机器断开或连上：它上面还在执行的任务，给网页的状态在 `lost` 和 `running` 之间变。
  function onMachine(machineId: string) {
    let any = false;
    for (const run of live.all()) {
      if (run.machineId !== machineId || run.endedAt) continue;
      publishRun(run);
      any = true;
    }
    // 机器列表里「最近一次任务」的状态跟着变。
    if (any) events.publish({ type: "changed", resource: "machines" });
  }

  hub.listen({
    onPart,
    onInput(job, event) {
      const run = live.get(job.id);
      if (!run) return;
      publishRun(run);
      live.enqueue("保存插话回执", () => markInput(db, job.id, event.messageId, event.state));
    },
    onContext(job) {
      const run = live.get(job.id);
      if (run && !run.endedAt) publishRun(run);
    },
    onRetryChange(job) {
      const run = live.get(job.id);
      if (run && !run.endedAt) publishRun(run);
    },
    onJobEnd,
    onConnect: (hello) => onMachine(hello.machineId),
    onDisconnect: onMachine,
  });

  return {
    /**
     * 一次任务结束了，按 hub 报结束时一样收尾：失败时补上原因、发事件、排进写库队列。
     * 任务开始时机器刚好断开、没有发出去时由派发那边直接调用。已经收过尾的什么都不做。
     */
    ended: onJobEnd,
  };
}
