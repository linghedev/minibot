/**
 * 普通回复、同步分派、异步联系和回报共用的任务入口。先准备模型上下文，再把请求、任务、回复和业务关联放在同一事务里。
 * 事务提交后按顺序推送，最后下发给 runner。独立任务只拿自己的工作资料，不能接管发起人的设备、附件或外发目标。
 */
import { randomUUID } from "node:crypto";
import type { Job, JobModel } from "@minibot/protocol";
import { type Message, type MessageReference, messageReference } from "@minibot/protocol/api";
import type { Db, Executor } from "#core/db/client.ts";
import type { RunOrigin } from "#core/db/schema/index.ts";
import type { Hub, JobState } from "#core/hub/hub.ts";
import type { Events } from "#core/ws/events.ts";
import type { AttachmentsService } from "#features/files/attachments.service.ts";
import { initialMcpTools } from "./initial-tools.ts";
import type { LiveRuns } from "./live-runs.ts";
import { retryParts } from "./messages.presenter.ts";
import { insertMessage, retryReply, type MessageRow } from "./messages.repository.ts";
import { findMachineName, insertRun, type WakeBot } from "./runs.repository.ts";
import { presentRun } from "./runs.presenter.ts";

/** 开始任务时由各功能提供的字段（`app.ts` 交进来的 `job-context.ts`）。 */
export type JobContextOf = (input: {
  bot: { id: string; memory: string };
  triggerId: string | undefined;
}) => Promise<Pick<Job, "botMemory" | "skills" | "mcpTools" | "attachments">>;

/** 发给一位 Bot 的任务。成员派发和同事分派共用落库、推送、选取技能与机器的流程。 */
export type Launch = {
  chatId: string;
  reference: MessageReference;
  placeId?: string;
  fireId?: string | undefined;
  retry?: { reply: MessageRow; model?: string | undefined } | undefined;
  skillCommand?: string | undefined;
  memberText?: string | undefined;
  teamMemory: string;
  teammates?: Job["teammates"];
  groupCollaboration?: boolean;
  /** 只有同步分派随父任务停止。 */
  parentId?: string;
  /** 写入真实的交接消息。它取代预先提供的引用，并且先于对方的回复广播。 */
  beforeInsert?: (tx: Executor, runId: string) => Promise<Message>;
  /** 交接关系或回报领取失败时，整个任务一起回滚。 */
  afterInsert?: (tx: Executor, runId: string, messageId: string) => Promise<void>;
  direct?: boolean;
  origin: RunOrigin;
};

/** 准备与下发一次任务。调用方须在派发队列里核对工作环境、模型与当前成员。 */
export function createLauncher(deps: {
  routing: typeof import("#features/im/delivery.service.ts").routing;
  db: Db;
  hub: Hub;
  events: Events;
  live: LiveRuns;
  attachments: AttachmentsService;
  jobContext: JobContextOf;
  ended: (job: JobState) => void;
  computerAvailable?: (memberId: string, deviceTargets?: Job["deviceTargets"]) => boolean;
}) {
  const { db, hub, events, live, attachments, jobContext } = deps;
  // 先让网页知道任务对应哪条回复，再交给 runner，避免第一段输出找不到位置。
  return async function start(
    task: Launch,
    bot: WakeBot,
    machineId: string,
    model: JobModel,
    sessionId: string,
    prompt: string,
  ) {
    const id = randomUUID();
    const fireId = task.fireId ?? null;
    const independent = task.origin.kind === "delegated";
    const context = await jobContext({
      bot,
      triggerId: independent ? undefined : task.reference.id,
    });
    const initialTools = initialMcpTools(task.memberText, context.mcpTools);
    const machineName = await findMachineName(db, machineId);
    const parts = task.retry ? retryParts(task.retry.reply) : [];
    const { run, message, im, handoff, triggerId } = await db.transaction(async (tx) => {
      const request = await task.beforeInsert?.(tx, id);
      const reference = request ? messageReference(request) : task.reference;
      const runRow = await insertRun(tx, {
        id,
        channelId: task.chatId,
        sessionId,
        botId: bot.id,
        machineId,
        workspaceId: bot.id,
        memoryRevision: bot.memoryRevision,
        origin: task.origin,
        modelRef: `${model.provider}/${model.id}`,
        fireId,
      });
      const reply = task.retry
        ? await retryReply(tx, task.retry.reply, id, parts)
        : await insertMessage(
            tx,
            {
              channelId: task.chatId,
              authorKind: "bot",
              authorId: bot.id,
              fireId,
              runId: id,
              reference,
              parts,
            },
            request?.id,
          );
      await deps.routing.start(tx, id, reference.id, reply.id, task.placeId);
      await task.afterInsert?.(tx, id, reply.id);
      return {
        run: runRow,
        message: reply,
        im: !independent && (await deps.routing.available(tx, bot.id)),
        handoff: request,
        triggerId: reference.id,
      };
    });
    if (handoff) events.publish({ type: "message", message: handoff });
    if (task.retry) {
      events.publish({
        type: "run",
        chatId: task.chatId,
        messageId: message.id,
        botId: bot.id,
        run: presentRun(run),
        retry: { previousRunId: task.retry.reply.runId, parts },
      });
    } else events.publish({ type: "message", message: live.message(message, run) });

    // 思考强度每次开任务时按 Bot 现在的设置取，所以改了之后从下一次任务开始生效。模型不支持思考时不带，Bot 存的值不动。
    const thinking = bot.thinking !== "off" && model.reasoning === true ? bot.thinking : undefined;
    const wasRunning = hub.running().some((job) => job.botId === bot.id);
    const deviceTargets = task.origin.kind === "member" ? task.origin.deviceTargets : undefined;
    attachments.grant(id, context.attachments);
    if (!task.parentId || hub.acceptsWork(task.parentId))
      hub.startJob(
        {
          machineId,
          ...(machineName !== undefined && { machineName }),
          sessionId,
          bot: { id: bot.id, name: bot.name, prompt: bot.prompt },
          model,
          ...(independent && { independent: true }),
          ...(task.groupCollaboration && { groupCollaboration: true }),
          ...(deviceTargets && { deviceTargets }),
          ...(deviceTargets?.length !== 0 &&
            (task.origin.kind === "member" || task.origin.kind === "routine") && { devices: true }),
          ...(task.direct &&
            task.origin.kind === "member" &&
            model.input?.includes("image") &&
            deps.computerAvailable?.(task.origin.memberId, deviceTargets) && { computer: true }),
          ...(thinking && { thinking }),
          teamMemory: task.teamMemory,
          ...(im && { im: true }),
          ...context,
          ...(initialTools.length && { initialMcpTools: initialTools }),
          ...(task.teammates?.length && { teammates: task.teammates }),
          ...(task.skillCommand && { skillCommand: task.skillCommand }),
          prompt,
        },
        id,
      );
    // 从判断在线到这里，机器刚好断开了：任务没有发出去，按失败收尾。
    const job: JobState = hub.job(id) ?? {
      id,
      machineId,
      botId: bot.id,
      sessionId,
      ...(independent && { independent: true }),
      status: "failed",
      error:
        task.parentId && !hub.acceptsWork(task.parentId)
          ? "分派任务已结束"
          : "工作环境刚刚离线，任务没有发出去",
      parts: [],
      partial: false,
      usage: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
      seq: 0,
      token: "",
      mcpTools: new Map(),
    };
    // 后续增量下标、执行中快照和最终入库都从同一份工作记录起算。
    job.parts.push(...parts);
    live.add({
      id,
      messageId: message.id,
      chatId: task.chatId,
      botId: bot.id,
      machineId,
      fireId,
      startedAt: run.startedAt,
      origin: task.origin,
      triggerId,
      ...(task.groupCollaboration && { groupCollaboration: true }),
      ...(task.teammates?.length && { teammates: task.teammates }),
      job,
    });
    if (job.status !== "running") deps.ended(job);
    else {
      events.publish({ type: "changed", resource: "machines" });
      if (!wasRunning) events.publish({ type: "changed", resource: "bots" });
    }
    return { botId: bot.id, outcome: "started" as const, messageId: message.id, runId: id };
  };
}
