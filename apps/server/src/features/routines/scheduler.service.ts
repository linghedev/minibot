/**
 * 例行任务（PRD 4.6）的定时和触发：定时器、到点触发、立即触发和 webhook 共用的那段触发流程、上一次的交接（PRD R-5），
 * 以及跟着任务结束更新「上一次的结果」。触发时经 `dispatch`（`runs.dispatch`）在目标对话里发出指令并唤醒 Bot；
 * 任务做完时经 `onEnded`（`runs.onEnded`）登记的监听函数收到结果。这两个由 `app.ts` 接上，这里不 import runs。
 *
 * 几个不明显的选择：
 * - 「现在几点」和定时器从 `Clock` 来，测试里换成手动拨动的时钟。定时器只排最近的一次，到点触发后再算下一次；
 *   Node 的定时器最长约 24.8 天，更远的分几段等。
 * - 启动时先核对停机前的计划，把错过的时间写进发生记录，再从现在往后排。补跑只能由成员发起。
 * - 上一次还没做完时又触发了：不排队、不跳过，照样开始一次新的（PRD 第 5 节）。`last_*` 只跟着最近的一次触发，
 *   更早的那次做完时不再改它的状态；交接里写明上一次还没做完，带上它到当时为止的回复。
 * - 触发一条一条来（`fireTurn`）：两次触发同时到时，后一次的交接能读到前一次的触发标记。监控读取外部数据不占用它。
 * - Bot 被删、机器被移除时例行任务由外键级联删除，没有人通知这里：定时器到点时再查一次，不在了就丢掉这个定时器。
 */
import { randomUUID } from "node:crypto";
import type { Author, RoutineCheckResult, RunStatus, WatchRule } from "@minibot/protocol/api";
import { usesScheduledGrant } from "#features/devices/operations.repository.ts";
import type { Db, Executor } from "#core/db/client.ts";
import { AppError } from "#core/errors.ts";
import type { Events } from "#core/ws/events.ts";
import { replyText } from "#features/chats/prompt.ts";
import { type OccurrenceRow, resolveWatchFailures, steeringResults } from "./history.repository.ts";
import { createOccurrenceLog, overallStatus } from "./occurrences.service.ts";
import {
  deleteFiredOnce,
  findFireReply,
  findRoutine,
  listAllRoutines,
  type RoutineRow,
  setLastStatus,
  setNextAt,
} from "./routines.repository.ts";
import { formatTime, nextPlan } from "./schedule.ts";
import { type WatchNotice, watchText } from "./watch.ts";
import { type HookRequest, webhookText } from "./webhook.ts";

// setTimeout 能等的最长时间（毫秒），超过时 Node 会立即触发。
const MAX_WAIT = 2 ** 31 - 1;

/**
 * 「现在几点」和定时器。`setTimer` 返回取消这个定时器的函数；到点前取消的不会再调用 `fn`。
 * 正式运行用系统时钟，测试里换成可以手动拨动的。
 */
export type Clock = { now(): number; setTimer(fn: () => void, ms: number): () => void };

// 系统时钟。定时器不拦着进程退出。
const realClock: Clock = {
  now: () => Date.now(),
  setTimer(fn, ms) {
    const timer = setTimeout(fn, ms);
    timer.unref();
    return () => clearTimeout(timer);
  },
};

/** 一次触发是怎么来的：到点、webhook、成员在网页上立即触发。 */
export type Via = Extract<Author, { kind: "routine" }>["via"];

type FinalStatus = Exclude<RunStatus, "running" | "lost">;

/** 一个结束了的任务里这一层用到的部分（`features/chats/finish.service.ts` 的 `EndedRun`）。 */
export type EndedFireRun = { id: string; fireId?: string | undefined; status: FinalStatus };

// 触发时发出指令并唤醒 Bot（`runs.dispatch`）的参数里这一层用到的部分。
type FireDispatch = {
  chatId: string;
  author: Extract<Author, { kind: "routine" }>;
  text: string;
  mentionsIn: string;
  routineMentionBotIds?: string[];
  routineRevision: number;
  fireId: string;
  sessionId: string;
  steer: false;
  handoff?: string;
};

// `runs.dispatch` 的结果里这一层用到的部分：每个被唤醒的 Bot 的结果，`started` 时带着任务的 id。
type FireDispatched = { woken: { outcome: string; runId?: string | undefined }[] };

/**
 * 定时和触发这一层要用的东西。`dispatch`、`onEnded` 来自对话那边的 `features/chats/runs.service.ts`，`defaultTimezone` 来自设置，
 * 都由 `app.ts` 交进来。
 */
export type SchedulerDeps = {
  db: Db;
  /** 往网页发 `changed: routines`。 */
  events: Events;
  /** 发出指令并唤醒 Bot（`runs.dispatch`）。对话不存在时返回 `undefined`；存消息时数据库出错会抛出。 */
  dispatch: (input: FireDispatch) => Promise<FireDispatched | undefined>;
  /** 登记任务结束、写完库之后的监听函数（`runs.onEnded`）。 */
  onEnded: (listener: (run: EndedFireRun) => void) => void;
  /** 团队默认时区（设置里的 `defaultTimezone`）。 */
  defaultTimezone: () => Promise<string>;
  /** 不传就用系统时钟。 */
  clock?: Clock | undefined;
  /** 触发时按 ID 查当前绑定，回收站期间跳过且不补跑。 */
  document?: (id: string) => Promise<{ docId: string; paused: boolean; title: string } | undefined>;
  /** 成功建立基准或恢复读取时，在写入检查结果的同一事务里解除待处理的读取失败。 */
  checkWatch?: (
    input: { id: string; botId: string; revision: number; watch: WatchRule },
    onReadable: (tx: Executor) => Promise<void>,
  ) => Promise<{ kind: "quiet"; error?: string } | WatchNotice>;
};

type FireInput = {
  id: string;
  via: Via;
  request?: HookRequest | undefined;
  token?: string | undefined;
  revision?: number;
  scheduledAt?: Date | undefined;
  missed?: OccurrenceRow;
  notice?: WatchNotice;
};

type Fire = {
  routineId: string;
  deferredRemoval?: { id: string; revision: number };
  // `dispatch` 返回之前是 `undefined`：这期间做完的任务先放在 `early`。
  open?: Set<string>;
  early: { run: EndedFireRun; at: number }[];
  lastEndedAt?: number;
  statuses: Set<FinalStatus>;
  steered: Set<string>;
  reason?: string;
};

/** 定时和触发这一层，见 `createScheduler`。 */
export type Scheduler = ReturnType<typeof createScheduler>;

/**
 * 创建定时和触发这一层。一个 server 进程只建一个（`app.ts`）；它自己经 `onEnded` 登记任务结束的监听函数。
 * 建好之后要调用一次 `start` 把库里已有的例行任务排上定时；在那之前经 `reschedule` 排的照样会排上。
 */
export function createScheduler(deps: SchedulerDeps) {
  const { db, events } = deps;
  const clock = deps.clock ?? realClock;
  const log = createOccurrenceLog(db, () => clock.now());
  // 例行任务 id → 它现在的定时器。
  const timers = new Map<string, { at: number; cancel: () => void }>();
  const fires = new Map<string, Fire>();
  // 忙碌中的同一次任务可能接收多个定时指令，结束事件只带它原来的 fireId。
  const steering = new Map<string, Set<string>>();
  const checks = new Map<string, Promise<RoutineCheckResult>>();
  const background = new Set<Promise<unknown>>();
  let stopped = false;

  let writes: Promise<void> = Promise.resolve();
  const enqueue = (what: string, work: () => Promise<void>) => {
    writes = writes.then(work).catch((error: unknown) => console.error(`${what}失败：`, error));
  };
  let fireTurn: Promise<unknown> = Promise.resolve();

  const track = (work: Promise<unknown>) => {
    background.add(work);
    void work.finally(() => background.delete(work));
  };
  const changed = (botId: string) =>
    events.publish({ type: "changed", resource: "routines", botId });

  // ---- 定时器 ----

  function disarm(id: string) {
    timers.get(id)?.cancel();
    timers.delete(id);
  }

  function arm(id: string, at: number) {
    disarm(id);
    const entry = { at, cancel: () => {} };
    const wait = () => {
      const ms = at - clock.now();
      if (ms > MAX_WAIT) {
        entry.cancel = clock.setTimer(wait, MAX_WAIT);
        return;
      }
      entry.cancel = clock.setTimer(
        () => {
          if (timers.get(id) !== entry) return;
          timers.delete(id);
          track(onTimer(id, at));
        },
        Math.max(0, ms),
      );
    };
    timers.set(id, entry);
    wait();
  }

  function armSaved(row: RoutineRow) {
    if (stopped) return;
    const next = row.nextAt?.getTime();
    if (next === undefined) disarm(row.id);
    else arm(row.id, next);
    return next;
  }

  // 按现在的配置算下一次触发的时间，存进 `next_at` 并排上定时器。`after` 是从哪个时刻之后算，默认是现在。
  async function reschedule(
    row: RoutineRow,
    timezone: string,
    after = clock.now(),
  ): Promise<number | undefined> {
    const plan = nextPlan(row, timezone, after);
    const next = plan.nextAt?.getTime();
    if (
      row.nextAt?.getTime() !== next ||
      row.nextRevision !== plan.nextRevision ||
      row.nextTimezone !== plan.nextTimezone
    ) {
      if (!(await setNextAt(db, row, plan))) return;
      Object.assign(row, plan);
    }
    return armSaved(row);
  }

  async function onTimer(id: string, at: number) {
    try {
      const row = await findRoutine(db, id);
      // 已经被删（含 Bot、机器被删时的级联删除）或停用了：定时器已经从 `timers` 里拿掉，不再排。
      if (!row?.enabled || row.nextAt?.getTime() !== at || stopped) return;
      const scheduledAt = new Date(at);
      if (row.onceAt) {
        const fireId = await dispatchTurn({
          id,
          via: "schedule",
          scheduledAt,
          revision: row.revision,
        });
        // 删除定义会级联撤销设备权限。有授权的任务等本次执行结束后再删，期间仍允许所有者撤销。
        if (fireId && (await usesScheduledGrant(db, id))) {
          const active = fires.get(fireId);
          if (active) {
            active.deferredRemoval = { id, revision: row.revision };
            changed(row.botId);
            return;
          }
        }
        await deleteFiredOnce(db, row.id, row.revision);
        changed(row.botId);
        return;
      }
      try {
        if (row.watch) await check(row, scheduledAt);
        else await dispatchTurn({ id, via: "schedule", scheduledAt, revision: row.revision });
      } finally {
        // 触发出错也要排下一次，否则这条 cron 要等 server 重启才会再触发。
        if (!timers.has(id) && !stopped) {
          const paused = (await deps.document?.(id))?.paused ?? false;
          const next = await log.restore(id, await deps.defaultTimezone(), paused, at);
          if (next !== undefined && !timers.has(id) && !stopped) arm(id, next);
          changed(row.botId);
        }
      }
    } catch (error) {
      console.error(`例行任务 ${id} 到点触发出错：`, error);
    }
  }

  // ---- 触发 ----

  function settle(fire: Fire, run: EndedFireRun, at: number) {
    if (!fire.open?.delete(run.id)) return false;
    fire.statuses.add(run.status);
    fire.lastEndedAt = Math.max(fire.lastEndedAt ?? at, at);
    return true;
  }

  function finishIfDone(fireId: string, fire: Fire) {
    if (!fire.open || !fires.has(fireId)) return;
    if (fire.open.size > 0) {
      // 原列表在首个失败发生时即显示失败。发生记录要等最后一位 Bot 结束才能写实际结束时间。
      if (fire.statuses.has("failed"))
        enqueue(`更新例行任务 ${fire.routineId} 的状态`, async () => {
          const botId = await setLastStatus(db, fireId, "failed");
          if (botId) changed(botId);
        });
      return;
    }
    fires.delete(fireId);
    const endedAt = new Date(fire.lastEndedAt ?? clock.now());
    enqueue(`更新例行任务 ${fire.routineId} 的状态`, async () => {
      const botId = await log.finish(
        fireId,
        overallStatus(fire.statuses),
        endedAt,
        fire.reason,
        fire.deferredRemoval,
        fire.steered.size,
      );
      if (botId) changed(botId);
    });
  }

  function steerEnded(fireId: string, runId: string, at: number) {
    const awaiting = steering.get(runId);
    awaiting?.delete(fireId);
    if (!awaiting?.size) steering.delete(runId);
    const fire = fires.get(fireId);
    if (!fire?.open?.delete(runId)) return;
    fire.lastEndedAt = Math.max(fire.lastEndedAt ?? at, at);
    finishIfDone(fireId, fire);
  }

  deps.onEnded((run) => {
    for (const fireId of steering.get(run.id) ?? []) steerEnded(fireId, run.id, clock.now());
    if (!run.fireId) return;
    const fire = fires.get(run.fireId);
    if (!fire) return;
    const at = clock.now();
    if (!fire.open) return void fire.early.push({ run, at });
    if (settle(fire, run, at)) finishIfDone(run.fireId, fire);
  });

  // 上一次触发时这条例行任务所属的 Bot 的回复，作为这次的交接（PRD R-5）。第一次触发没有。
  async function handoff(row: RoutineRow, timezone: string): Promise<string | undefined> {
    if (!row.lastFireId) return undefined;
    const reply = await findFireReply(db, { fireId: row.lastFireId, botId: row.botId });
    const when = row.lastAt ? `${formatTime(row.lastAt.getTime(), timezone)}（${timezone}）` : "";
    const head = `这条例行任务上一次触发是在 ${when}`;
    if (!reply) return `${head}，那次没有留下你的回复。`;
    const text = replyText(reply.parts, reply.status).trim();
    const state =
      reply.status === "running"
        ? "那次还没做完，下面是到目前为止的回复"
        : reply.status === "partial"
          ? "那次只完成了一部分，下面是你的回复"
          : reply.status === "failed"
            ? "那次失败了，下面是你的回复"
            : reply.status === "cancelled"
              ? "那次被停止了，下面是你的回复"
              : "下面是你那次的回复";
    return `${head}，${state}：\n\n${text || "（没有文字）"}`;
  }

  async function fireNow(input: FireInput): Promise<string | undefined> {
    const { id, via, request, notice, scheduledAt, missed } = input;
    const row = await findRoutine(db, id);
    if (!row) return undefined;
    if (input.revision !== undefined && row.revision !== input.revision) return;
    if (via === "schedule" && (!row.enabled || stopped)) return;
    if (via === "webhook") {
      if (!row.webhookToken || (input.token !== undefined && input.token !== row.webhookToken))
        return;
      if (!row.enabled) throw new AppError("conflict", "这条例行任务已经停用，这次调用没有触发");
    }
    if (notice && (!row.enabled || !row.watch || stopped)) return;
    if (row.watch && !notice)
      throw new AppError("conflict", "这条例行任务正在监控，请用「立即检查」核对当前状态");
    const document = await deps.document?.(id);
    if (document?.paused) {
      if (via === "schedule") return undefined;
      throw new AppError("conflict", "关联文档已移入回收站或被删除，例行任务暂停");
    }
    const instruction = document
      ? row.instruction +
        `\n\n本任务维护文档「${document.title}」，docId 为 ${document.docId}。先用 doc 按需读取，只更新有变化的节点和记录。`
      : row.instruction;
    const timezone = row.timezone ?? (await deps.defaultTimezone());
    const fireId = randomUUID();
    const watchFailure =
      notice?.kind === "failure" ? notice.text.trim() || "监控检查失败" : undefined;
    const given = watchFailure ? undefined : await handoff(row, timezone);
    if (
      !(await log.register(row, {
        via,
        fireId,
        timezone,
        scheduledAt,
        missed,
        watchFailure,
        commit: notice?.commit,
      }))
    )
      return;

    const fire: Fire = {
      routineId: id,
      early: [],
      statuses: new Set<FinalStatus>(),
      steered: new Set(),
    };
    if (watchFailure) {
      fire.statuses.add("failed");
      fire.reason = watchFailure;
    }
    fires.set(fireId, fire);
    let dispatched: FireDispatched | undefined;
    try {
      dispatched = await deps.dispatch({
        chatId: row.channelId,
        author: { kind: "routine", id, botId: row.botId, name: row.name, via },
        text: notice
          ? watchText(instruction, notice)
          : request
            ? webhookText(instruction, request)
            : instruction,
        mentionsIn: watchFailure ? "" : row.instruction,
        ...(!watchFailure && row.mentionBotIds && { routineMentionBotIds: row.mentionBotIds }),
        routineRevision: row.revision,
        fireId,
        sessionId: randomUUID(),
        steer: false,
        ...(given && { handoff: given }),
      });
    } catch (error) {
      if (error instanceof AppError) fire.reason = error.message;
      else {
        console.error(`例行任务 ${id} 触发时出错：`, error);
        fire.reason = "派发时出错，请查看 server 日志";
      }
    }
    fire.open = new Set();
    if (!dispatched?.woken.length) {
      fire.statuses.add("failed");
      fire.reason ??= dispatched ? "未找到可执行的 Bot" : "目标对话已不存在";
    }
    for (const woken of dispatched?.woken ?? []) {
      if (woken.outcome === "started" && woken.runId) fire.open.add(woken.runId);
      else if (woken.outcome === "steered") {
        if (!woken.runId) {
          fire.statuses.add("partial");
          fire.reason ??= "无法核对插话是否已应用，请查看原对话";
          continue;
        }
        fire.steered.add(woken.runId);
        fire.open.add(woken.runId);
        const awaiting = steering.get(woken.runId) ?? new Set<string>();
        awaiting.add(fireId);
        steering.set(woken.runId, awaiting);
      } else fire.statuses.add("failed");
    }
    for (const { run, at } of fire.early) settle(fire, run, at);
    fire.early.length = 0;
    if (fire.steered.size) {
      // 先登记监听再读回执，覆盖派发结果返回前原任务就已结束的情况。
      const receipts = await steeringResults(db, [fireId]).catch((error: unknown) => {
        // 消息已经发出，不能让调用者把读取回执失败当成派发失败而重发。收尾时仍会核对回执。
        console.error(`读取例行任务 ${id} 的插话回执失败：`, error);
        return [];
      });
      for (const runId of fire.steered) {
        const receipt = receipts.find((r) => r.runId === runId);
        if (receipt?.status !== "running")
          steerEnded(fireId, runId, receipt?.endedAt?.getTime() ?? clock.now());
      }
    }
    changed(row.botId);
    finishIfDone(fireId, fire);
    return fireId;
  }

  // 触发一条一条来，见文件开头。
  function dispatchTurn(
    input: FireInput,
    verify?: () => Promise<void>,
  ): Promise<string | undefined> {
    const result = fireTurn.then(async () => {
      // 排队期间成员可能已撤销设备授权，补跑要等轮到本次派发再核对。
      if (verify) await verify();
      return fireNow(input);
    });
    // 当前调用方负责处理异常，下一次触发仍要继续。
    fireTurn = result.catch(() => undefined);
    return result;
  }

  async function readWatch(
    row: RoutineRow,
    scheduledAt?: Date,
    initial = false,
  ): Promise<RoutineCheckResult> {
    const { id, botId, revision, watch } = row;
    if (!watch) throw new AppError("conflict", "这条例行任务没有设置监控");
    if (!row.enabled) throw new AppError("conflict", "监控已停用，请先启用");
    if (!deps.checkWatch) throw new AppError("conflict", "监控暂不可用");
    if ((await deps.document?.(id))?.paused) {
      if (scheduledAt) return { kind: "quiet" };
      throw new AppError("conflict", "关联文档已移入回收站或被删除，例行任务暂停");
    }
    const result = await deps.checkWatch({ id, botId, revision, watch }, (tx) =>
      resolveWatchFailures(tx, id, revision, new Date(clock.now())),
    );
    const current = await findRoutine(db, id);
    if (stopped || !current?.enabled || current.revision !== revision || !current.watch)
      return { kind: "quiet" };
    if (result.kind === "quiet") {
      // 定时器续排和首检结束时也会刷新列表，手动检查则要在这里同步其他窗口的基准。
      if (!initial && !scheduledAt) changed(botId);
      return { kind: "quiet", ...(result.error && { error: result.error }) };
    }
    // 创建规则的 Bot 还在执行。首检只建立基准，不在同一对话唤醒自己，也不提前消费首次失败提醒。
    if (initial) return { kind: "quiet", ...(result.kind === "failure" && { error: result.text }) };
    const fireId = await dispatchTurn({
      id,
      via: scheduledAt ? "schedule" : "manual",
      revision,
      scheduledAt,
      notice: result,
    });
    return fireId ? { kind: result.kind, fireId } : { kind: "quiet" };
  }

  // 合并同一版本正在进行的检查，外部读取期间别的例行任务照常派发。
  function check(row: RoutineRow, scheduledAt?: Date, initial = false) {
    const key = `${row.id}/${row.revision}`;
    const prior = checks.get(key);
    if (prior) return prior;
    const pending = readWatch(row, scheduledAt, initial).finally(() => checks.delete(key));
    checks.set(key, pending);
    return pending;
  }

  return {
    /** 现在的时刻（毫秒），从时钟取。 */
    now: (): number => clock.now(),

    /** 新建、修改和启停时计划随定义一并写入，按落库时刻排定时器，避免写入期间跨过到点时间。 */
    armSaved,

    /** 定义已提交，立刻在派发队列外开始首检。来源失败时保留已创建的任务，等下次检查重试。 */
    prime(row: RoutineRow) {
      if (stopped || !row.enabled || !row.watch || !deps.checkWatch) return;
      track(
        check(row, undefined, true)
          .catch(() => {
            // 此时任务已保存。首检失败不能把创建报告成失败，否则模型可能重建任务。
          })
          .then(() => changed(row.botId)),
      );
    },

    /**
     * 按 `row` 现在的配置算下一次触发的时间，存进 `next_at`（并改 `row.nextAt`），排上定时器；不会再触发的清掉定时器。
     * 停用的、`stop` 之后的不排。
     * @param timezone 团队默认时区：`row` 没写时区时按它算
     * @param after 从哪个时刻之后算，默认是现在
     * @returns 下一次触发的时刻；不会再定时触发时是 `undefined`
     */
    reschedule,

    /** 清掉一条例行任务的定时器（删除它之前调用）。 */
    disarm,

    /**
     * 触发一次：在它发到的对话里以例行任务为作者发出指令（webhook 触发的附上请求带来的内容），唤醒它所属的 Bot，
     * 带上上一次的交接，记下这次的触发标记；所属的 Bot 的任务都做完之后更新「上一次的结果」。触发一条一条来。
     * 返回时指令已经发出、Bot 已经唤醒，还没做完。
     * @param via 怎么触发的，写进那条指令的作者里
     * @returns 这次的触发标记；没有这条例行任务时是 `undefined`
     */
    async fire(id: string, via: Via, request?: HookRequest, token?: string) {
      if (via !== "schedule") return dispatchTurn({ id, via, request, token });
      const row = await findRoutine(db, id);
      if (!row?.enabled || !row.nextAt) return;
      if (!row.watch)
        return dispatchTurn({ id, via, scheduledAt: row.nextAt, revision: row.revision });
      const result = await check(row, row.nextAt);
      return result.kind === "quiet" ? undefined : result.fireId;
    },

    /** 补跑使用手动授权，在领取时还要核对原记录和任务版本。 */
    async makeup(missed: OccurrenceRow, verify: () => Promise<void>) {
      const fireId = await dispatchTurn(
        { id: missed.routineId, via: "manual", revision: missed.revision, missed },
        verify,
      );
      if (!fireId) throw new AppError("conflict", "例行任务已修改或删除，不能补跑");
      return fireId;
    },

    /** 成员明确要求检查当前的监控来源，未达到提醒条件时不发消息。 */
    async check(id: string) {
      const row = await findRoutine(db, id);
      if (!row) throw new AppError("not-found", "没有这条例行任务");
      return check(row);
    },

    /**
     * 在对话任务恢复后调用。先核对未收尾的执行，再按停机前的计划登记漏跑和续排定时器。
     */
    async start(): Promise<void> {
      await log.recover();
      const timezone = await deps.defaultTimezone();
      for (const row of await listAllRoutines(db)) {
        const paused = (await deps.document?.(row.id))?.paused ?? false;
        const next = await log.restore(row.id, timezone, paused);
        if (!stopped && next !== undefined) arm(row.id, next);
      }
    },

    /** 清掉全部定时器，之后不再排新的。进程退出前、测试结束时调用。已经开始的触发不受影响。 */
    stop(): void {
      stopped = true;
      for (const id of timers.keys()) disarm(id);
    },

    /** 现在排着的定时器：例行任务 id → 到点的时刻。测试里用来确认定时器排上了、清掉了。 */
    scheduled(): Map<string, number> {
      return new Map([...timers].map(([id, timer]) => [id, timer.at]));
    },

    /** 等到调用这一刻已经开始的到点触发和状态写入都做完。测试里拨完时钟后用它等结果落库。不会失败。 */
    async settled(): Promise<void> {
      while (background.size > 0) await Promise.allSettled(background);
      await Promise.allSettled(checks.values());
      await fireTurn;
      await writes;
    },
  };
}
