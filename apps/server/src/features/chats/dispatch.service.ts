/**
 * 唤醒和派发（PRD 4.3、6.4）：存下一条消息，找出要唤醒的 Bot，给每个 Bot 开一次任务或把消息作为插话交给它正在执行的任务。
 * 由 `runs.service.ts` 建一次；背景在 `history.service.ts`，提示词的文字在 `prompt.ts`。
 *
 * 唤醒一个 Bot 的五种结果，按这个顺序判断：没有机器（D1）或机器离线，替它发一条只有 `notice` 的消息；它正在这个对话的同一段上下文里执行，
 * 消息作为插话交给那次任务，不产生新的回复；没有可用的模型，同样发一条 `notice`；否则开始一次任务。
 * 开始任务时先在一个事务里写好任务和回复，再下发给 runner。首次派发发 `message`，重试在原回复上发 `run`，
 * 这样网页先知道回复对应哪一次任务，之后才收到它的内容。
 *
 * 同一群的接话在 group-delivery.service.ts 里保序。实际唤醒用 exclusive 串行处理，后一条能看到前一条开出来的任务，于是算插话，
 * 不会给同一个 Bot 在同一段上下文里开出两个任务（runner 上它们会同时写一个会话文件）。
 */
import { isDeepStrictEqual } from "node:util";
import type { JobAttachment, TaskDeviceTarget } from "@minibot/protocol";
import {
  type Author,
  type GroupMention,
  findMentions,
  skillCommand,
  type Message,
  messageReference,
  retryMode,
  type RetryMessageBody,
} from "@minibot/protocol/api";
import type { Db } from "#core/db/client.ts";
import { requireReadyWorkspace } from "#features/bots/workspace.service.ts";
import { AppError } from "#core/errors.ts";
import { type Hub, type JobState, storable } from "#core/hub/hub.ts";
import { findJobModel, modelProblem, type Models } from "#core/llm/llm.ts";
import type { Events } from "#core/ws/events.ts";
import type { AttachmentsService } from "#features/files/attachments.service.ts";
import { type ChatRow, findChat } from "./chats.repository.ts";
import { groupTargets } from "./group-selection.ts";
import { type GroupSelection, createGroupDelivery } from "./group-delivery.service.ts";
import { markGroupPending } from "./group-delivery.repository.ts";
import type { EndedRun } from "./finish.service.ts";
import {
  chatAllowsBot,
  chatAllowsMember,
  resolveGroupMentions,
  routineMentions,
} from "./chats.service.ts";
import { createLauncher, type JobContextOf } from "./launch.service.ts";
import { createCollaborations } from "./delegation.service.ts";
import type { History } from "./history.service.ts";
import type { LiveRuns } from "./live-runs.ts";
import { findSentMessage, messagesByIds, type MessageRow } from "./messages.repository.ts";
import type { MessagesService, StoreInput } from "./messages.service.ts";
import {
  buildPrompt,
  noModelNotice,
  offlineNotice,
  type Spoken,
  withQuote,
  steerText,
  unusableModelNotice,
} from "./prompt.ts";
import {
  findMachineLastSeen,
  markMixed,
  listWakeBots,
  readWakeSettings,
  type WakeBot,
} from "./runs.repository.ts";

/**
 * `dispatch` 的参数。`sessionId`、`steer`、`handoff` 三项只对「作者指定的 Bot」生效：作者是成员时是被唤醒的每一个 Bot，
 * 作者是例行任务时只是它所属的那个 Bot；例行任务的指令里另外 `@` 到的 Bot 和被成员 `@` 时一样，用对话的 id 作会话、允许插话、没有交接。
 */
export type DispatchInput = {
  external?: StoreInput["external"];
  chatId: string;
  /** 谁发的：成员，或例行任务（这时它所属的 Bot 一定被唤醒，不用在文字里 `@`）。 */
  author: Exclude<Author, { kind: "bot" }>;
  text: string;
  replyTo?: string | undefined;
  clientMessageId?: string | undefined;
  /** 指定时只允许原发起人在这些设备上请求单步操作。 */
  deviceTargets?: TaskDeviceTarget[] | undefined;
  routineRevision?: number;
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
  /** 保存指令时点名的群内 Bot，派发前按当前名单重新核对，避免同名的另一位接手。 */
  routineMentionBotIds?: string[];
  /** 网页选择的群成员，位置与编号由服务端重新核对。 */
  mentions?: GroupMention[] | undefined;
  /**
   * D7：成员这条消息带的附件，`POST /api/uploads` 得到的文件 id，按显示的顺序。调用方已经校验过（附件这一层的 `check`）；
   * 和消息存在同一个事务里，期间被别的消息抢先用掉或者被清掉时整条消息不存，抛附件这一层的 `AppError`。
   */
  attachments?: readonly string[];
};

/**
 * 一个 Bot 被唤醒的结果。`started` 是开始了一次任务，`steered` 是作为插话交给了正在执行的任务（没有新的回复），
 * `no-machine`、`offline`、`no-model` 是没执行、替它发了一条提示，`failed` 是 server 自己出了错（原因在日志里）。
 * `messageId` 是这次产生的回复，`steered` 时没有；`runId` 指向新任务或接收插话的旧任务。
 */
export type Woken = {
  botId: string;
  outcome: "started" | "steered" | "no-machine" | "offline" | "no-model" | "failed";
  messageId?: string;
  runId?: string;
};

/** `dispatch` 的结果：存下来的那条消息，和每个被唤醒的 Bot 各自的结果（按唤醒的先后）。 */
export type Dispatched = { message: Message; woken: Woken[] };

// 唤醒这一条消息里的 Bot 时都要用的东西。
type Wake = {
  chat: ChatRow;
  allBots: WakeBot[];
  recipients: string[];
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

// 同一次请求已经接手的同事无需再次分工。外部群输入不开放内部协作工具。
function teammates(wake: Wake, botId: string) {
  const { chat, input, allBots } = wake;
  if (input.author.kind !== "member" || input.external || wake.trigger.source) return [];
  const direct = chat.botId === null ? undefined : findMentions(input.text, allBots);
  return allBots
    .filter(
      (bot) =>
        bot.id !== botId &&
        (direct
          ? direct.includes(bot.id)
          : chatAllowsBot(chat, bot.id) && !wake.recipients.includes(bot.id)),
    )
    .map(({ id, name }) => ({ id, name }));
}

// 选择顺序不影响操作上限，数据库也不会保留 JSON 对象的键顺序。
function sameTargets(stored: TaskDeviceTarget[] | null, sent: TaskDeviceTarget[] | undefined) {
  if (!stored || !sent) return !stored && !sent;
  return (
    stored.length === sent.length &&
    stored.every(({ deviceId, capabilities }) => {
      const other = sent.find((item) => item.deviceId === deviceId);
      return (
        other?.capabilities.length === capabilities.length &&
        capabilities.every((item) => other.capabilities.includes(item))
      );
    })
  );
}

/**
 * 创建唤醒和派发这一部分。由 `runs.service.ts` 建一次。
 * @param deps `messages` 存消息、替 Bot 发没执行的说明；`history` 找背景；`jobContext` 取一次任务里由各条功能提供的字段，
 *   开始任务时调用一次，出错时这个 Bot 按「server 出错了，未执行」处理；`ended` 是任务没发出去时按结束收尾（`streaming.service.ts`）
 */
export function createDispatcher(deps: {
  requiresReview: (runId: string) => Promise<boolean>;
  routing: typeof import("#features/im/delivery.service.ts").routing;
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
  onEnded: (listener: (run: EndedRun) => void) => void;
  selection: GroupSelection;
  invalidateDeviceAccess?: (jobId: string) => void;
  invalidateComputer?: (jobId: string) => void;
  computerAvailable?: (memberId: string, deviceTargets?: TaskDeviceTarget[]) => boolean;
  checkDevices: (memberId: string, deviceTargets: TaskDeviceTarget[], direct: boolean) => void;
}) {
  const { db, hub, models, messages, live, attachments, history } = deps;
  const start = createLauncher(deps);

  // 派发的队列：一次只处理一条消息。
  let turn: Promise<unknown> = Promise.resolve();
  function exclusive<T>(work: () => Promise<T>): Promise<T> {
    const result = turn.then(work);
    turn = result.catch(() => {});
    return result;
  }

  const groups = createGroupDelivery({
    db,
    hub,
    selection: deps.selection,
    events: deps.events,
    exclusive,
  });

  // 首次派发失败用提示回复成员。重试失败时保留原回复，让网页就地显示原因。
  async function say(wake: Wake, botId: string, text: string) {
    if (wake.retry) throw new AppError("conflict", text);
    const note = {
      chatId: wake.chat.id,
      botId,
      fireId: wake.input.fireId,
      reference: messageReference(wake.message),
      part: { kind: "notice" as const, text },
    };
    if (!wake.input.external) return messages.say(note);
    const message = await db.transaction(async (tx) => {
      const reply = await messages.write(tx, note);
      await deps.routing.notice(tx, wake.trigger.id, reply.id);
      return reply;
    });
    messages.publish(message);
    return message;
  }

  async function wakeBot(wake: Wake, bot: WakeBot): Promise<Woken> {
    const { chat, input } = wake;
    const { author } = input;
    // 外部群消息也落在 Bot 自己的对话里。按原消息判断接收范围，避免重试或同一成员插话时借用私人授权。
    const externalGroup = wake.trigger.source?.group === true;
    // `sessionId`、`steer`、`handoff` 只对作者指定的 Bot 生效，见 `DispatchInput`。
    const chosen = author.kind === "member" || author.botId === bot.id;
    const sessionId = (chosen ? input.sessionId : undefined) ?? chat.id;
    const maySteer = chosen ? (input.steer ?? true) : true;

    let machineId: string;
    try {
      machineId = await requireReadyWorkspace(db, hub, bot);
    } catch (error) {
      if (!(error instanceof AppError)) throw error;
      const offline =
        bot.machineId && !hub.isOnline(bot.machineId) && error.message.includes("离线");
      const lastSeenAt = offline ? await findMachineLastSeen(db, bot.machineId!) : undefined;
      const notice = lastSeenAt
        ? offlineNotice(lastSeenAt.getTime(), Date.now(), wake.timezone)
        : error.message + "。未执行。";
      const message = await say(wake, bot.id, notice);
      return { botId: bot.id, outcome: offline ? "offline" : "no-machine", messageId: message.id };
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
        // 本人也可能改口取消上一步。先作废当前帧和待批准动作，再转交插话。
        deps.invalidateComputer?.(busy.id);
        if (
          externalGroup ||
          author.kind !== "member" ||
          busy.origin?.kind !== "member" ||
          busy.origin.memberId !== author.id
        ) {
          // 先作废正在等待的决定，再把不同主体的话交给模型。
          busy.origin = { kind: "mixed" };
          busy.groupCollaboration = false;
          busy.teammates = [];
          deps.invalidateDeviceAccess?.(busy.id);
          await markMixed(db, busy.id);
        }
        // 登记和发出之间，任务可能结束或进入停止流程。让收尾等到本次登记确定归属。
        const sent = await live.ordered(async () => {
          if (busy.endedAt) return false;
          const recorded = await db.transaction((tx) =>
            deps.routing.record(
              tx,
              busy.id,
              wake.trigger.id,
              input.external?.source.placeId ?? null,
              true,
            ),
          );
          if (!recorded) return false;
          if (!busy.endedAt) {
            if (
              hub.steer(
                busy.id,
                steerText(said, wake.timezone),
                wake.attachments,
                wake.skillCommand,
                wake.trigger.id,
              )
            ) {
              attachments.grant(busy.id, wake.attachments);
              return true;
            }
          }
          await db.transaction((tx) => deps.routing.release(tx, busy.id, wake.trigger.id));
          return false;
        });
        if (sent) {
          if (busy.teammates)
            busy.teammates = busy.teammates.filter((peer) => !wake.recipients.includes(peer.id));
          return { botId: bot.id, outcome: "steered", runId: busy.id };
        }
        if (!busy.endedAt) {
          const message = await say(
            wake,
            bot.id,
            hub.isOnline(busy.machineId)
              ? "上次任务正在停止，这条消息未执行。请在停止后重新发送。"
              : "工作环境离线，这条消息未执行。请在重新连接后发送。",
          );
          return { botId: bot.id, outcome: "failed", messageId: message.id };
        }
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
    return start(
      {
        chatId: chat.id,
        direct: chat.botId === bot.id,
        reference: messageReference(wake.message),
        ...(input.external && { placeId: input.external.source.placeId }),
        origin: externalGroup
          ? { kind: "mixed" }
          : author.kind === "member"
            ? {
                kind: "member",
                memberId: author.id,
                ...(input.deviceTargets && { deviceTargets: input.deviceTargets }),
              }
            : chosen && input.routineRevision !== undefined
              ? {
                  kind: "routine",
                  routineId: author.id,
                  via: author.via,
                  revision: input.routineRevision,
                }
              : { kind: "mixed" },
        fireId: input.fireId,
        retry: wake.retry,
        skillCommand: wake.skillCommand,
        memberText: author.kind === "member" ? wake.text : undefined,
        teamMemory: wake.teamMemory,
        teammates: teammates(wake, bot.id),
        ...(chat.botId === null &&
          author.kind === "member" &&
          !wake.trigger.source && { groupCollaboration: true }),
      },
      bot,
      machineId,
      model,
      sessionId,
      prompt,
    );
  }

  async function prepareWake(
    chat: ChatRow,
    allBots: WakeBot[],
    trigger: MessageRow,
    message: Message,
    input: DispatchInput,
    recipients: string[],
  ): Promise<Wake> {
    const settings = await readWakeSettings(db);
    const text = storable(input.text);
    return {
      chat,
      allBots,
      recipients,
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
    // 工具入队后可能来不及把步骤写进回复，旧网页仍会提供整条重试。
    if (mode === "review" || (run && (await deps.requiresReview(run.id))))
      throw new AppError("conflict", "请先核对已执行的操作");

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
    if (!chatAllowsMember(chat, memberId)) throw new AppError("conflict", "请先加入群聊");
    const allBots = await listWakeBots(db);
    const bot = allBots.find((candidate) => candidate.id === reply.authorId);
    if (!bot) throw new AppError("not-found", "没有这个 Bot");
    if (chat.botId === null && !chatAllowsBot(chat, bot.id))
      throw new AppError("conflict", `Bot「${bot.name}」不在这个群聊里`);
    if (trigger.deviceTargets)
      deps.checkDevices(memberId, trigger.deviceTargets, chat.botId !== null);
    const attached = await attachments.of([trigger.id]);
    const message = live.message(trigger, null, attached.get(trigger.id));
    const wake = await prepareWake(
      chat,
      allBots,
      trigger,
      message,
      {
        chatId: chat.id,
        author: { kind: "member", id: memberId },
        text: trigger.parts[0].text,
        deviceTargets: trigger.deviceTargets ?? undefined,
        steer: false,
      },
      [bot.id, ...(trigger.mentions ?? []).filter((m) => m.kind === "bot").map((m) => m.id)],
    );
    await wakeBot({ ...wake, retry: { reply, model: body.model } }, bot);
  }

  async function existingMessage(
    input: DispatchInput,
    memberId: string,
    clientMessageId: string,
  ): Promise<Message | undefined> {
    const existing = await findSentMessage(db, memberId, clientMessageId);
    if (!existing) return;
    const files = (await attachments.of([existing.id])).get(existing.id) ?? [];
    const text = existing.parts[0];
    if (
      existing.channelId !== input.chatId ||
      text?.kind !== "text" ||
      text.text !== storable(input.text) ||
      existing.reference?.id !== input.replyTo ||
      (input.mentions !== undefined &&
        !isDeepStrictEqual(existing.mentions ?? [], input.mentions)) ||
      !sameTargets(existing.deviceTargets, input.deviceTargets) ||
      JSON.stringify(files.map((file) => file.id)) !== JSON.stringify(input.attachments ?? [])
    )
      throw new AppError("conflict", "这条消息已发送，内容已变更，请核对后再发");
    return live.message(existing, null, files);
  }

  function checkDeviceTargets(
    chat: ChatRow,
    memberId: string,
    targetIds: string[],
    devices: TaskDeviceTarget[],
  ) {
    if (devices.length && !targetIds.length)
      throw new AppError("invalid", "使用设备时请指定接收任务的 Bot。");
    if (
      [...live.all()].some(
        (run) =>
          targetIds.includes(run.botId) &&
          run.chatId === chat.id &&
          run.job.sessionId === chat.id &&
          !run.endedAt,
      )
    )
      throw new AppError("conflict", "当前任务尚未结束，请在新任务中选择设备。");
    deps.checkDevices(memberId, devices, chat.botId !== null);
  }

  async function deliver(
    chat: ChatRow,
    allBots: WakeBot[],
    trigger: MessageRow,
    message: Message,
    input: DispatchInput,
    ids: string[],
  ) {
    const woken: Woken[] = [];
    if (!ids.length) return woken;
    const wake = await prepareWake(chat, allBots, trigger, message, input, ids);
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
    return woken;
  }

  async function dispatchNow(input: DispatchInput): Promise<Dispatched | undefined> {
    const chat = await findChat(db, input.chatId);
    if (!chat) return undefined;
    const { author } = input;
    const text = storable(input.text);
    const mentionText = input.mentionsIn ?? text;
    const fileIds = input.attachments ?? [];
    if (author.kind === "member") {
      if (!chatAllowsMember(chat, author.id)) throw new AppError("conflict", "请先加入群聊");
      if (input.clientMessageId) {
        const prior = await existingMessage(input, author.id, input.clientMessageId);
        if (prior) return { message: prior, woken: [] };
      }
    }
    const allBots = await listWakeBots(db);
    const direct = chat.botId;
    const group = direct === null;
    let targets: string[] | undefined;
    let mentions: GroupMention[] | undefined;
    if (author.kind === "member") {
      if (group) {
        mentions = await resolveGroupMentions(db, chat, mentionText, allBots, input.mentions);
        const [quoted] = input.replyTo ? await messagesByIds(db, [input.replyTo]) : [];
        targets = groupTargets({
          text: mentionText,
          mentions,
          reference:
            quoted?.message.channelId === chat.id
              ? messageReference(live.message(quoted.message, quoted.run))
              : undefined,
          leadBotId: chat.leadBotId,
          autoReply: chat.autoReply && !input.external,
          bots: allBots.filter((bot) => chatAllowsBot(chat, bot.id)),
        });
      } else {
        if (input.mentions?.length) throw new AppError("invalid", "只能在群聊中指定群成员");
        targets = [direct];
      }
      await attachments.check(fileIds, author.id);
      // 空列表明确要求仅使用工作环境，也不能插入已经有设备访问范围的任务。
      if (input.deviceTargets)
        checkDeviceTargets(chat, author.id, targets ?? [], input.deviceTargets);
      // 群里先把原文交给成员，离线的 Bot 各自留下未执行说明。单聊沿用拒收、不消耗附件的约定。
      if (!group && !input.external) {
        const bot = allBots.find((item) => item.id === chat.botId);
        if (bot) await requireReadyWorkspace(db, hub, bot);
      }
    } else {
      if (group && !chatAllowsBot(chat, author.botId))
        throw new AppError("conflict", "例行任务所属 Bot 不在这个群聊里");
      const mentioned = routineMentions(chat, mentionText, allBots);
      if (input.routineMentionBotIds && !isDeepStrictEqual(input.routineMentionBotIds, mentioned))
        throw new AppError("conflict", "指令中点名的 Bot 已变更，请核对群聊名单和指令");
      targets = [...new Set([author.botId, ...(group ? mentioned : [direct])])];
    }

    const needsDelivery =
      author.kind === "member" &&
      group &&
      !input.external &&
      (targets === undefined || targets.length > 0);
    const queued = needsDelivery && (targets === undefined || groups.pending(chat.id));
    const { row: trigger, message } = await messages.store({
      chatId: chat.id,
      author,
      text,
      fireId: input.fireId,
      attachments: fileIds,
      external: input.external,
      replyTo: input.replyTo,
      clientMessageId: input.clientMessageId,
      deviceTargets: input.deviceTargets,
      ...(mentions?.length && { mentions }),
      ...(needsDelivery && { onStored: markGroupPending }),
    });
    if (queued) {
      groups.enqueue({
        chat,
        bots: allBots,
        message,
        memberId: author.id,
        explicit: targets,
        async deliver(updated, bots, ids) {
          if (input.deviceTargets) {
            try {
              checkDeviceTargets(updated, author.id, ids, input.deviceTargets);
            } catch (error) {
              if (error instanceof AppError) return "群消息已发出，Bot 未执行。" + error.message;
              throw error;
            }
          }
          await deliver(updated, bots, trigger, message, input, ids);
          return undefined;
        },
      });
      return { message, woken: [] };
    }
    const dispatch = () => deliver(chat, allBots, trigger, message, input, targets ?? []);
    if (!needsDelivery) return { message, woken: await dispatch() };
    const woken = await groups.immediate(message.id, dispatch);
    return { message, woken: woken ?? [] };
  }

  return {
    ...createCollaborations({
      db,
      hub,
      models,
      live,
      exclusive,
      start,
      messages,
      onEnded: deps.onEnded,
    }),
    recoverGroups: groups.recover,
    closeGroups: groups.close,

    /** 只唤醒原回复的 Bot。和普通派发串行，重复点击或其他设备已重试时拒绝旧请求。 */
    retry(messageId: string, memberId: string, body: RetryMessageBody): Promise<void> {
      return exclusive(() => retryNow(messageId, memberId, body));
    },

    /**
     * 在一个对话里发一条消息并唤醒该唤醒的 Bot：存下消息、发 `message` 事件，然后逐个唤醒（见本文件开头的五种结果）。
     * 成员在 Bot 自己的对话里发消息时唤醒它；群聊中按点名、引用和群设置判断。
     * 例行任务的所属 Bot 总会被唤醒。
     * 普通群消息等待接话时先返回原消息和空的 woken。其他请求返回时任务已经下发；做完时会发 `run` 事件，并调用 `onEnded` 登记的监听函数。
     * @returns 对话不存在时返回 `undefined`，什么都不做
     * @throws 成员在群聊里点名群外 Bot，或存消息出错时抛出；消息存下后唤醒 Bot 出错记为 `failed`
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
