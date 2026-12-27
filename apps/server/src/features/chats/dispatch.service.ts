/**
 * 唤醒和派发（PRD 4.3、6.4）：存下一条消息，找出要唤醒的 Bot，给每个 Bot 开一次任务或把消息作为插话交给它正在执行的任务。
 * 由 `runs.service.ts` 建一次；背景在 `history.service.ts`，提示词的文字在 `prompt.ts`。
 *
 * 唤醒一个 Bot 的五种结果，按这个顺序判断：没有机器（D1）或机器离线，替它发一条只有 `notice` 的消息；它正在这个对话的同一段上下文里执行，
 * 消息作为插话交给那次任务，不产生新的回复；没有可用的模型，同样发一条 `notice`；否则开始一次任务。
 * 开始任务时先在一个事务里写好任务和回复，再下发给 runner。首次派发发 `message`，重试在原回复上发 `run`，
 * 这样网页先知道回复对应哪一次任务，之后才收到它的内容。
 *
 * 派发一条一条来（`exclusive` 排队）：两条消息同时到时，后一条能看到前一条开出来的任务，于是算插话，
 * 不会给同一个 Bot 在同一段上下文里开出两个任务（runner 上它们会同时写一个会话文件）。
 */
import { randomUUID } from "node:crypto";
import type { Job, JobAttachment } from "@minibot/protocol";
import {
  type Author,
  findMentions,
  skillCommand,
  type Message,
  messageReference,
  retryMode,
  type RetryMessageBody,
} from "@minibot/protocol/api";
import type { Db } from "#core/db/client.ts";
import { AppError } from "#core/errors.ts";
import { type Hub, type JobState, storable } from "#core/hub/hub.ts";
import { findJobModel, modelProblem, type Models } from "#core/llm/llm.ts";
import type { Events } from "#core/ws/events.ts";
import type { AttachmentsService } from "#features/files/attachments.service.ts";
import { type ChatRow, findChat } from "./chats.repository.ts";
import type { History } from "./history.service.ts";
import type { LiveRuns } from "./live-runs.ts";
import {
  insertMessage,
  messagesByIds,
  type MessageRow,
  retryReply,
} from "./messages.repository.ts";
import type { MessagesService } from "./messages.service.ts";
import {
  buildPrompt,
  noMachineNotice,
  noModelNotice,
  offlineNotice,
  type Spoken,
  withQuote,
  steerText,
  unusableModelNotice,
} from "./prompt.ts";
import {
  findMachineLastSeen,
  findMachineName,
  insertRun,
  listWakeBots,
  readWakeSettings,
  type WakeBot,
} from "./runs.repository.ts";
import { presentRun } from "./runs.presenter.ts";

/**
 * `dispatch` 的参数。`sessionId`、`steer`、`handoff` 三项只对「作者指定的 Bot」生效：作者是成员时是被唤醒的每一个 Bot，
 * 作者是例行任务时只是它所属的那个 Bot；例行任务的指令里另外 `@` 到的 Bot 和被成员 `@` 时一样，用对话的 id 作会话、允许插话、没有交接。
 */
export type DispatchInput = {
  chatId: string;
  /** 谁发的：成员，或例行任务（这时它所属的 Bot 一定被唤醒，不用在文字里 `@`）。 */
  author: Exclude<Author, { kind: "bot" }>;
  text: string;
  replyTo?: string | undefined;
  /** 例行任务的触发标记：这条消息、被唤醒的 Bot 的回复和任务都带着它。 */
  fireId?: string;
  /** 任务接着哪段上下文。不写就是对话的 id：每个 Bot 在每个对话里固定是一段。例行任务每次触发传一个新的 id（PRD R-5）。 */
  sessionId?: string;
  /**
   * Bot 正在同一个对话、同一段上下文里执行时，这条消息是否作为插话交给那次任务。默认是。
   * 写 `false` 时一定开一个新任务，这时 `sessionId` 要是一个新的 id，否则两个任务会同时写同一个会话文件。
   */
  steer?: boolean;
  /** 放在提示词最前面的交接内容，如这条例行任务上一次运行的结果。对话里最近的消息不用放进来，会自动带上。 */
  handoff?: string;
  /**
   * 群聊里在哪段文字中找 `@`，不写就是 `text`。webhook 触发时 `text` 后面附着调用方发来的内容，
   * 只在指令里找，免得请求里碰巧写了 `@Bot名` 就唤醒别的 Bot。
   */
  mentionsIn?: string;
  /**
   * D7：成员这条消息带的附件，`POST /api/uploads` 得到的文件 id，按显示的顺序。调用方已经校验过（附件这一层的 `check`）；
   * 和消息存在同一个事务里，期间被别的消息抢先用掉或者被清掉时整条消息不存，抛附件这一层的 `AppError`。
   */
  attachments?: readonly string[];
};

/**
 * 一个 Bot 被唤醒的结果。`started` 是开始了一次任务，`steered` 是作为插话交给了正在执行的任务（没有新的回复），
 * `no-machine`、`offline`、`no-model` 是没执行、替它发了一条提示，`failed` 是 server 自己出了错（原因在日志里）。
 * `messageId` 是这次产生的回复，`steered` 时没有；`runId` 只有 `started` 才有。
 */
export type Woken = {
  botId: string;
  outcome: "started" | "steered" | "no-machine" | "offline" | "no-model" | "failed";
  messageId?: string;
  runId?: string;
};

/** `dispatch` 的结果：存下来的那条消息，和每个被唤醒的 Bot 各自的结果（按唤醒的先后）。 */
export type Dispatched = { message: Message; woken: Woken[] };

/** 开始任务时由各功能提供的字段（`app.ts` 交进来的 `job-context.ts`）。 */
export type JobContextOf = (input: {
  bot: { id: string; memory: string };
  triggerId: string;
}) => Promise<Pick<Job, "botMemory" | "skills" | "mcpTools" | "attachments">>;

// 唤醒这一条消息里的 Bot 时都要用的东西。
type Wake = {
  chat: ChatRow;
  allBots: WakeBot[];
  trigger: MessageRow;
  /** 这条消息在接口里的样子，`createdAt` 是毫秒。 */
  message: Message;
  input: DispatchInput;
  retry?: { reply: MessageRow; model?: string | undefined };
  text: string;
  skillCommand: string | undefined;
  timezone: string;
  teamMemory: string;
  defaultModel: string | null;
  /** 这条消息的附件，插话时交给 runner；开始任务时由 `jobContext` 另外查。 */
  attachments: JobAttachment[];
};

/**
 * 创建唤醒和派发这一部分。由 `runs.service.ts` 建一次。
 * @param deps `messages` 存消息、替 Bot 发没执行的说明；`history` 找背景；`jobContext` 取一次任务里由各条功能提供的字段，
 *   开始任务时调用一次，出错时这个 Bot 按「server 出错了，未执行」处理；`ended` 是任务没发出去时按结束收尾（`streaming.service.ts`）
 */
export function createDispatcher(deps: {
  db: Db;
  hub: Hub;
  models: Models;
  events: Events;
  messages: MessagesService;
  live: LiveRuns;
  attachments: AttachmentsService;
  history: History;
  jobContext: JobContextOf;
  ended: (job: JobState) => void;
}) {
  const { db, hub, models, events, messages, live, attachments, history, jobContext } = deps;

  // 派发的队列：一次只处理一条消息。
  let turn: Promise<unknown> = Promise.resolve();
  function exclusive<T>(work: () => Promise<T>): Promise<T> {
    const result = turn.then(work);
    turn = result.catch(() => {});
    return result;
  }

  // 首次派发失败用提示回复成员。重试失败时保留原回复，让网页就地显示原因。
  function say(wake: Wake, botId: string, text: string) {
    if (wake.retry) throw new AppError("conflict", text);
    return messages.say({
      chatId: wake.chat.id,
      botId,
      fireId: wake.input.fireId,
      reference: messageReference(wake.message),
      part: { kind: "notice", text },
    });
  }

  // 先让网页知道任务对应哪条回复，再交给 runner，避免第一段输出找不到位置。
  async function start(
    wake: Wake,
    bot: WakeBot,
    machineId: string,
    model: NonNullable<ReturnType<typeof findJobModel>>,
    sessionId: string,
    prompt: string,
  ): Promise<Woken> {
    const id = randomUUID();
    const fireId = wake.input.fireId ?? null;
    const context = await jobContext({ bot, triggerId: wake.trigger.id });
    const machineName = await findMachineName(db, machineId);
    const { run, message } = await db.transaction(async (tx) => {
      const runRow = await insertRun(tx, {
        id,
        channelId: wake.chat.id,
        sessionId,
        botId: bot.id,
        machineId,
        fireId,
      });
      const reply = wake.retry
        ? await retryReply(tx, wake.retry.reply, id)
        : await insertMessage(tx, {
            channelId: wake.chat.id,
            authorKind: "bot",
            authorId: bot.id,
            fireId,
            runId: id,
            reference: messageReference(wake.message),
            parts: [],
          });
      return { run: runRow, message: reply };
    });
    if (wake.retry) {
      events.publish({
        type: "run",
        chatId: wake.chat.id,
        messageId: message.id,
        botId: bot.id,
        run: presentRun(run),
        retry: { previousRunId: wake.retry.reply.runId, parts: message.parts },
      });
    } else events.publish({ type: "message", message: live.message(message, run) });

    // 思考强度每次开任务时按 Bot 现在的设置取，所以改了之后从下一次任务开始生效。模型不支持思考时不带，Bot 存的值不动。
    const thinking = bot.thinking !== "off" && model.reasoning === true ? bot.thinking : undefined;
    const wasRunning = hub.running().some((job) => job.botId === bot.id);
    attachments.grant(id, context.attachments);
    hub.startJob(
      {
        machineId,
        ...(machineName !== undefined && { machineName }),
        sessionId,
        bot: { id: bot.id, name: bot.name, prompt: bot.prompt },
        model,
        ...(thinking && { thinking }),
        teamMemory: wake.teamMemory,
        ...context,
        ...(wake.skillCommand && { skillCommand: wake.skillCommand }),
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
      status: "failed",
      error: "机器刚刚离线，任务没有发出去",
      parts: [],
      partial: false,
      usage: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
      seq: 0,
      token: "",
      mcpTools: new Map(),
    };
    // 后续增量下标、执行中快照和最终入库都从同一份工作记录起算。
    job.parts.push(...message.parts);
    live.add({
      id,
      messageId: message.id,
      chatId: wake.chat.id,
      botId: bot.id,
      machineId,
      fireId,
      startedAt: run.startedAt,
      job,
    });
    if (job.status !== "running") deps.ended(job);
    else {
      events.publish({ type: "changed", resource: "machines" });
      if (!wasRunning) events.publish({ type: "changed", resource: "bots" });
    }
    return { botId: bot.id, outcome: "started", messageId: message.id, runId: id };
  }

  async function wakeBot(wake: Wake, bot: WakeBot): Promise<Woken> {
    const { chat, input } = wake;
    const { author } = input;
    // `sessionId`、`steer`、`handoff` 只对作者指定的 Bot 生效，见 `DispatchInput`。
    const chosen = author.kind === "member" || author.botId === bot.id;
    const sessionId = (chosen ? input.sessionId : undefined) ?? chat.id;
    const maySteer = chosen ? (input.steer ?? true) : true;

    const { machineId } = bot;
    if (!machineId) {
      const message = await say(wake, bot.id, noMachineNotice());
      return { botId: bot.id, outcome: "no-machine", messageId: message.id };
    }
    if (!hub.isOnline(machineId)) {
      const lastSeenAt = (await findMachineLastSeen(db, machineId))?.getTime() ?? Date.now();
      const notice = offlineNotice(lastSeenAt, Date.now(), wake.timezone);
      const message = await say(wake, bot.id, notice);
      return { botId: bot.id, outcome: "offline", messageId: message.id };
    }

    const said: Spoken = {
      who: await history.speaker(wake, bot),
      at: wake.message.createdAt,
      text: wake.text || (wake.attachments.length > 0 ? "（只发了附件，没有文字）" : ""),
    };
    if (maySteer || wake.retry) {
      const busy = [...live.all()].find(
        (run) =>
          run.botId === bot.id &&
          run.chatId === chat.id &&
          run.job.sessionId === sessionId &&
          !run.endedAt,
      );
      if (busy) {
        if (wake.retry) throw new AppError("conflict", "这个 Bot 还在处理当前对话");
        attachments.grant(busy.id, wake.attachments);
        if (hub.steer(busy.id, steerText(said, wake.timezone), wake.attachments, wake.skillCommand))
          return { botId: bot.id, outcome: "steered" };
      }
    }

    const ref = wake.retry?.model ?? bot.model ?? wake.defaultModel;
    const model = ref ? findJobModel(models, ref) : undefined;
    // 模型选好之后它的 provider 被退出了：任务发出去也只会在第一次调用模型时失败，所以在这里就说明原因。
    const unusable = ref && model ? await modelProblem(models, ref) : undefined;
    if (!model || unusable) {
      const notice = unusable
        ? unusableModelNotice(unusable)
        : noModelNotice(
            wake.retry?.model ?? bot.model ?? undefined,
            wake.defaultModel ?? undefined,
          );
      const message = await say(wake, bot.id, notice);
      return { botId: bot.id, outcome: "no-model", messageId: message.id };
    }

    const before = await history.background(wake, bot, sessionId, machineId);
    const owner = wake.allBots.find((other) => other.id === chat.botId);
    const prompt = buildPrompt({
      where:
        chat.botId === null
          ? `群聊「${chat.name ?? ""}」`
          : chat.botId === bot.id
            ? "你自己的对话"
            : `Bot ${owner?.name ?? ""} 的对话`,
      background: before.said,
      first: before.first,
      trigger: said,
      triggerKind: author.kind === "routine" && author.botId !== bot.id ? "mention" : author.kind,
      handoff: chosen ? input.handoff : undefined,
      timezone: wake.timezone,
    });
    return start(wake, bot, machineId, model, sessionId, prompt);
  }

  async function prepareWake(
    chat: ChatRow,
    allBots: WakeBot[],
    trigger: MessageRow,
    message: Message,
    input: DispatchInput,
  ): Promise<Wake> {
    const settings = await readWakeSettings(db);
    const text = storable(input.text);
    return {
      chat,
      allBots,
      trigger,
      message,
      input,
      // 引用只作为上下文，在找完群聊里的 @ 之后再拼进去，插话也能读到。
      skillCommand:
        input.author.kind === "member" ? skillCommand(text, chat.botId ? [] : allBots) : undefined,
      text: withQuote(text, message.reference),
      timezone: settings.defaultTimezone,
      teamMemory: settings.teamMemory,
      defaultModel: settings.defaultModel,
      attachments: message.attachments?.length ? await attachments.forJob(trigger.id) : [],
    };
  }

  async function retryNow(
    messageId: string,
    memberId: string,
    body: RetryMessageBody,
  ): Promise<void> {
    // 网页可能在收到结束事件后、任务结果写完库前立刻点重试。
    if (body.runId && live.get(body.runId)?.endedAt) await live.settled();
    const [previous] = await messagesByIds(db, [messageId]);
    if (!previous) throw new AppError("not-found", "没有这条回复");
    const { message: reply, run } = previous;
    if (reply.runId !== body.runId) throw new AppError("conflict", "这条回复已经更新");
    const mode = retryMode(live.message(reply, run), memberId);
    if (!mode || !reply.reference || run?.status === "running")
      throw new AppError("conflict", "这条回复不能重试");
    if (mode === "review") throw new AppError("conflict", "请先核对已执行的操作");

    // 引用仅保存摘要。原文、引用的上一条消息和附件都从成员那条消息取。
    const [original] = await messagesByIds(db, [reply.reference.id]);
    const trigger = original?.message;
    if (
      !trigger ||
      trigger.channelId !== reply.channelId ||
      trigger.authorKind !== "member" ||
      trigger.authorId !== memberId ||
      trigger.parts[0]?.kind !== "text"
    )
      throw new AppError("conflict", "找不到原请求");
    const chat = await findChat(db, reply.channelId);
    if (!chat) throw new AppError("not-found", "没有这个对话");
    const allBots = await listWakeBots(db);
    const bot = allBots.find((candidate) => candidate.id === reply.authorId);
    if (!bot) throw new AppError("not-found", "没有这个 Bot");
    const attached = await attachments.of([trigger.id]);
    const message = live.message(trigger, null, attached.get(trigger.id));
    const wake = await prepareWake(chat, allBots, trigger, message, {
      chatId: chat.id,
      author: { kind: "member", id: memberId },
      text: trigger.parts[0].text,
      steer: false,
    });
    await wakeBot({ ...wake, retry: { reply, model: body.model } }, bot);
  }

  async function dispatchNow(input: DispatchInput): Promise<Dispatched | undefined> {
    const chat = await findChat(db, input.chatId);
    if (!chat) return undefined;
    const { author } = input;
    const text = storable(input.text);
    const fileIds = input.attachments ?? [];
    const { row: trigger, message } = await messages.store({
      chatId: chat.id,
      author,
      text,
      fireId: input.fireId,
      attachments: fileIds,
      replyTo: input.replyTo,
    });

    const allBots = await listWakeBots(db);
    // Bot 自己的对话里消息只交给它；群聊里是被 @ 的。例行任务所属的 Bot 排在最前面，不用 @。
    const mentioned =
      chat.botId === null ? findMentions(input.mentionsIn ?? text, allBots) : [chat.botId];
    const ids = new Set([...(author.kind === "routine" ? [author.botId] : []), ...mentioned]);
    const woken: Woken[] = [];
    if (ids.size === 0) return { message, woken };

    const wake = await prepareWake(chat, allBots, trigger, message, input);
    for (const botId of ids) {
      const bot = allBots.find((candidate) => candidate.id === botId);
      if (!bot) continue;
      try {
        woken.push(await wakeBot(wake, bot));
      } catch (error) {
        // 消息已经存下了，所以不让这次请求失败（网页会以为没发出去而重发）；在对话里说明这个 Bot 没有执行。
        console.error(`唤醒 Bot ${bot.id} 出错：`, error);
        const failed = { botId, outcome: "failed" } as const;
        const said = "server 出错了，未执行。原因在 server 的日志里。";
        woken.push(
          await say(wake, bot.id, said).then(
            (reply) => ({ ...failed, messageId: reply.id }),
            () => failed,
          ),
        );
      }
    }
    return { message, woken };
  }

  return {
    /** 只唤醒原回复的 Bot。和普通派发串行，重复点击或其他设备已重试时拒绝旧请求。 */
    retry(messageId: string, memberId: string, body: RetryMessageBody): Promise<void> {
      return exclusive(() => retryNow(messageId, memberId, body));
    },

    /**
     * 在一个对话里发一条消息并唤醒该唤醒的 Bot：存下消息、发 `message` 事件，然后逐个唤醒（见本文件开头的五种结果）。
     * 成员发消息和例行任务触发都走它。Bot 自己的对话里唤醒的是那个 Bot；群聊里是文字中 `@` 到的 Bot，一个都没有时只存消息。
     * 返回时被唤醒的 Bot 的任务已经下发，但还没有做完；做完时会发 `run` 事件，并调用 `onEnded` 登记的监听函数。
     * @returns 对话不存在时返回 `undefined`，什么都不做
     * @throws 存这条消息时出错会抛出；消息存下之后唤醒某个 Bot 出的错不抛出，记在那个 Bot 的结果里（`failed`）
     */
    dispatch(input: DispatchInput): Promise<Dispatched | undefined> {
      return exclusive(() => dispatchNow(input));
    },

    /**
     * 排进派发的队列执行 `work`：它和 `dispatch` 一条一条来，不会和唤醒 Bot 交错。换机器用它（D1）：
     * 判断「它有没有正在执行的任务」和改 `machine_id` 之间，不会有消息按旧的机器开出任务。
     * @throws `work` 抛的错原样抛出，不影响队列里后面的
     */
    exclusive,
  };
}
