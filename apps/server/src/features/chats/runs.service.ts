/**
 * 消息和任务（PRD 4.3、6.4）对外的那一层：发消息并唤醒 Bot（`dispatch`，成员发消息的 `send` 也经它）、停止任务、
 * server 启动时收拾上次没结束的任务（`recover`）、任务结束的通知（`onEnded`）、等写库（`settled`）。
 * 它把下面几部分接起来，各自的规则写在各自的文件开头：
 * - 唤醒和派发：`dispatch.service.ts`（背景在 `history.service.ts`）；
 * - 执行中的回复和流式推送：`streaming.service.ts`，它往 hub 上登记回调；
 * - 结束时落库：`finish.service.ts`；
 * - 它们共用的执行中的任务和写库队列：`live-runs.ts`（由 `app.ts` 建好交进来，取消息和已读也用它）。
 * 只管经 `dispatch` 开出来的任务，直接调用 `hub.startJob` 开的任务它不过问。
 */
import { isDeviceTool, type SessionSearchArgs } from "@minibot/protocol";
import type {
  Message,
  Part,
  ReviseMessageBody,
  SendMessageBody,
  TaskDeviceTarget,
} from "@minibot/protocol/api";
import type { Db, Executor } from "#core/db/client.ts";
import { AppError } from "#core/errors.ts";
import { type CallSource, type Hub, interruptedPart } from "#core/hub/hub.ts";
import type { Models } from "#core/llm/llm.ts";
import type { Events } from "#core/ws/events.ts";
import type { AttachmentsService } from "#features/files/attachments.service.ts";
import { interruptedOperations } from "#features/devices/operations.repository.ts";
import { createComparisons } from "./comparisons.service.ts";
import { createDispatcher, type JobContextOf } from "./dispatch.service.ts";
import { createRunFinish } from "./finish.service.ts";
import { historyAccess } from "./history.repository.ts";
import { createHistory } from "./history.service.ts";
import type { LiveRuns } from "./live-runs.ts";
import { presentPart } from "./messages.presenter.ts";
import {
  findReplyOfRun,
  repliesOfRuns,
  updateMessageParts,
  searchMessageRows,
} from "./messages.repository.ts";
import type { MessagesService } from "./messages.service.ts";
import type { ReadsService } from "./reads.service.ts";
import { presentRun } from "./runs.presenter.ts";
import { cancelRun, failRunning, findRun } from "./runs.repository.ts";
import { createRunStreaming } from "./streaming.service.ts";

const RESTART_ERROR = "server 重启，任务中断";

/** 消息和任务这一层要用的东西。 */
export type RunsServiceDeps = {
  routing: typeof import("#features/im/delivery.service.ts").routing;
  db: Db;
  /** runner 的连接：下发、插话、停止任务，回复的变化从它的回调来。 */
  hub: Hub;
  /** 查 Bot 选的模型能不能用。 */
  models: Models;
  /** 发 `message`、`part.delta`、`part`、`run` 和 `changed` 事件。 */
  events: Events;
  /** 存消息、替 Bot 发没执行的说明。 */
  messages: MessagesService;
  /** 执行中的任务和写库队列（`live-runs.ts`），和消息这一层、已读共用。 */
  live: LiveRuns;
  /** 校验和存附件、任务的附件清单、能下载哪些附件（`features/files/`）。 */
  attachments: AttachmentsService;
  invalidateDeviceAccess?: (jobId: string) => void;
  /** 同一成员的插话也会改变电脑操作要达成的目标。 */
  invalidateComputer?: (jobId: string) => void;
  /** 仅在成员本次选中的设备范围内查找已启用的电脑操作。 */
  computerAvailable?: (memberId: string, deviceTargets?: TaskDeviceTarget[]) => boolean;
  checkDevices: (memberId: string, deviceTargets: TaskDeviceTarget[], direct: boolean) => void;
  /** 成员发了消息之后标成读到了自己这条。 */
  reads: ReadsService;
  /** 取一次任务里由各条功能提供的字段（`app.ts` 交进来的 `job-context.ts`），开始任务时调用一次。 */
  jobContext: JobContextOf;
};

/** 消息和任务这一层，见 `createRunsService`。 */
export type RunsService = ReturnType<typeof createRunsService>;

/**
 * 创建消息和任务这一层。一个 server 进程只建一个（`app.ts`）。它自己往 `hub` 上登记回调（`hub.listen`），不用在 `createHub` 时传。
 */
export function createRunsService(deps: RunsServiceDeps) {
  const { db, hub, events, live, attachments, reads } = deps;
  const finish = createRunFinish({ db, live, routing: deps.routing });
  const streaming = createRunStreaming({ db, hub, events, live, finish: finish.save });
  const history = createHistory({ db, live, attachments });
  const dispatcher = createDispatcher({
    routing: deps.routing,
    db,
    hub,
    models: deps.models,
    events,
    messages: deps.messages,
    live,
    attachments,
    history,
    jobContext: deps.jobContext,
    ended: streaming.ended,
    ...(deps.invalidateDeviceAccess && { invalidateDeviceAccess: deps.invalidateDeviceAccess }),
    ...(deps.invalidateComputer && { invalidateComputer: deps.invalidateComputer }),
    ...(deps.computerAvailable && { computerAvailable: deps.computerAvailable }),
    checkDevices: deps.checkDevices,
  });

  return {
    /** 见 `dispatch.service.ts` 的 `dispatch`：在一个对话里发一条消息并唤醒该唤醒的 Bot。 */
    comparisons: createComparisons(deps, dispatcher.exclusive),
    dispatch: dispatcher.dispatch,
    /** 只给这次任务有权联系的同事分派，等待对方独立的回复落库。 */
    delegate: dispatcher.delegate,

    /** 等派发写完关联的 Bot 回复再改原请求，确保所有引用都能同步更新。 */
    revise(id: string, memberId: string, body?: ReviseMessageBody | string) {
      return dispatcher.exclusive(() => deps.messages.revise(id, memberId, body));
    },

    /** 在原回复上重试，不产生新消息或已读事件。 */
    retry: dispatcher.retry,

    /** 只回传当前来源可见的消息片段。检索前过滤权限，返回前再检查任务是否已停止、混用身份或被移出群聊。 */
    async searchHistory(source: CallSource, args: SessionSearchArgs) {
      const run = live.get(source.jobId);
      if (
        !run ||
        run.botId !== source.botId ||
        run.job.sessionId !== source.sessionId ||
        run.origin?.kind !== "member"
      )
        throw historyDenied();
      const memberId = run.origin.memberId;
      const check = async () => {
        const scope = await historyAccess(db, source.jobId, source.botId, memberId);
        const here = scope?.allowed.find((chat) => chat.id === run.chatId);
        if (
          !scope ||
          !here ||
          run.endedAt ||
          live.get(run.id) !== run ||
          run.origin?.kind !== "member" ||
          run.origin.memberId !== memberId
        )
          throw historyDenied();
        const expand = args.scope === "available";
        if (expand && (scope.placeId !== null || !here.botId)) throw historyDenied();
        return { placeId: scope.placeId, chats: expand ? scope.allowed : [here] };
      };
      const access = await check();
      const limit = args.limit ?? 8;
      const rows = await searchMessageRows(db, { q: args.query, before: args.before }, limit + 1, {
        chatIds: access.chats.map((chat) => chat.id),
        runId: run.id,
        placeId: access.placeId,
        from: args.from,
        until: args.until,
      });
      const current = await check();
      if (current.placeId !== access.placeId) throw historyDenied();
      const items = rows.slice(0, limit).map((row) => {
        const chat = current.chats.find((c) => c.id === row.chatId);
        if (!chat) throw historyDenied();
        const path = chat.botId
          ? "/bots/" + encodeURIComponent(chat.botId)
          : "/chats/" + encodeURIComponent(chat.id);
        return {
          id: row.id,
          at: row.createdAt.toISOString(),
          chat: chat.name ?? "自己的对话",
          text: row.text,
          url: path + "?message=" + encodeURIComponent(row.id),
        };
      });
      return JSON.stringify({ items, ...(rows.length > limit && { before: items.at(-1)?.id }) });
    },

    /**
     * 成员在对话里发一条消息（PRD C-1 ～ C-3，D7）：确认附件能用，经 `dispatch` 存下并唤醒 Bot，再标成他读到了自己这条（D3）。
     * 返回时被唤醒的 Bot 的任务已经下发，但不等它们做完；Bot 的回复从 `/ws` 来。
     * @param body 已经由请求体的 schema 校验过
     * @returns 存下的消息
     * @throws 附件不能用时 `AppError("invalid" | "conflict", …)`；没有这个对话时 `AppError("not-found", "没有这个对话")`
     */
    async send(
      chatId: string,
      memberId: string,
      body: SendMessageBody,
      consumeSchedule?: (tx: Executor) => Promise<void>,
    ): Promise<Message> {
      const ids = body.attachments ?? [];
      const sent = await dispatcher.dispatch({
        chatId,
        author: { kind: "member", id: memberId },
        text: body.text,
        replyTo: body.replyTo,
        consumeSchedule,
        clientMessageId: body.clientMessageId,
        deviceTargets: body.deviceTargets,
        attachments: ids,
      });
      if (!sent) throw new AppError("not-found", "没有这个对话");
      if (!consumeSchedule) await reads.markSent(memberId, sent.message);
      return sent.message;
    },

    /** 见 `dispatch.service.ts` 的 `exclusive`：排进派发的队列执行。 */
    exclusive: dispatcher.exclusive,

    /**
     * 停止一次任务（PRD C-5）。机器在线时让 runner 停下，任务等它报告后才变成已停止；机器离线时立即标成已停止。
     * 已经结束的什么都不做。库里还是 `running`、内存里却没有的任务（结束时没写成库）在这里直接标成已停止，发 `run` 事件。
     * @returns 有没有这个任务
     */
    async stop(runId: string): Promise<boolean> {
      if (hub.stop(runId) || live.get(runId)) return true;
      const run = await findRun(db, runId);
      if (!run) return false;
      if (run.status !== "running") return true;
      const endedAt = new Date();
      await cancelRun(db, runId, endedAt);
      const message = await findReplyOfRun(db, runId);
      if (message)
        events.publish({
          type: "run",
          chatId: message.channelId,
          messageId: message.id,
          botId: run.botId,
          run: presentRun({ ...run, status: "cancelled", endedAt }),
        });
      return true;
    },

    /**
     * server 启动时调用一次，在开始接受 runner 的连接之前：上次进程退出时还在执行的任务，内存里的状态已经丢了，
     * 把它们在库里标成失败（原因是「server 重启，任务中断」），回复里还在执行的工具调用改成 `error`，最后加一段 `notice` 写明原因。
     * 机器上这些任务可能还在跑：它们的任务令牌已经失效，runner 重连时 hub 会让它们停下。
     * @returns 收拾了几个任务
     */
    async recover(): Promise<number> {
      const interrupted = await failRunning(db, [...live.ids()], RESTART_ERROR);
      if (interrupted.length === 0) return 0;
      for (const reply of await repliesOfRuns(db, interrupted)) {
        const parts: Part[] = reply.parts.map((source) => {
          const part = presentPart(source);
          return part.kind === "tool" && part.state === "running" ? interruptedPart(part) : part;
        });
        // 设备已有持久回执而共享回复尚未定时存盘时，也必须显示结果并阻止无提示重试。
        if (reply.runId) {
          for (const item of await interruptedOperations(db, reply.runId)) {
            const index = parts.findIndex(
              (p) => p.kind === "tool" && isDeviceTool(p.tool) && p.id === item.toolCallId,
            );
            const part: Part = {
              kind: "tool",
              tool: item.action === "computer" ? "computer" : "device",
              target: "",
              id: item.toolCallId,
              state: item.status === "succeeded" ? "ok" : "error",
              device: { id: item.id, status: item.status },
            };
            if (index < 0) parts.push(part);
            else parts[index] = part;
          }
        }
        parts.push({ kind: "notice", text: `任务失败：${RESTART_ERROR}` });
        await updateMessageParts(db, reply.id, parts);
      }
      return interrupted.length;
    },

    /** 见 `finish.service.ts` 的 `onEnded`：登记任务结束、结果写完库之后调用的监听函数。 */
    onEnded: finish.onEnded,

    /**
     * 等到调用这一刻已经排进队列的写库都执行完。删除 Bot、移除机器之前用它，让被停掉的任务先把最后的回复存下来；测试里用它等落库完成。
     * 不会失败：队列里某一条出错只打印。
     */
    settled: live.settled,
  };
}

function historyDenied() {
  return new AppError("conflict", "当前任务不能检索这一范围的历史消息。");
}
