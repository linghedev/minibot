/**
 * 例行任务（PRD 4.6）的定时和触发：定时器、到点触发、立即触发和 webhook 共用的那段触发流程、上一次的交接（PRD R-5），
 * 以及跟着任务结束更新「上一次的结果」。触发时经 `dispatch`（`runs.dispatch`）在目标对话里发出指令并唤醒 Bot；
 * 任务做完时经 `onEnded`（`runs.onEnded`）登记的监听函数收到结果。这两个由 `app.ts` 接上，这里不 import runs。
 *
 * 几个不明显的选择：
 * - 「现在几点」和定时器从 `Clock` 来，测试里换成手动拨动的时钟。定时器只排最近的一次，到点触发后再算下一次；
 *   Node 的定时器最长约 24.8 天，更远的分几段等。
 * - server 停着的时候错过的触发不补：启动时从「现在」往后算下一次。一次性的例行任务时间已经过了的，启动时把它停用并留着，
 *   成员在网页上能看到，可以立即触发一次或删除；不在启动时补跑，因为那时各台机器的 runner 多半还没连上，补跑也只会得到「机器离线」。
 * - 上一次还没做完时又触发了：不排队、不跳过，照样开始一次新的（PRD 第 5 节）。`last_*` 只跟着最近的一次触发，
 *   更早的那次做完时不再改它的状态；交接里写明上一次还没做完，带上它到当时为止的回复。
 * - 触发一条一条来（`fireTurn`）：两次触发同时到时，后一次的交接能读到前一次的触发标记。
 * - Bot 被删、机器被移除时例行任务由外键级联删除，没有人通知这里：定时器到点时再查一次，不在了就丢掉这个定时器。
 */
import { randomUUID } from "node:crypto";
import type { Author, RunStatus, HookRequest } from "@minibot/protocol/api";
import { usesScheduledGrant } from "#features/devices/operations.repository.ts";
import type { Db } from "#core/db/client.ts";
import { AppError } from "#core/errors.ts";
import type { Events } from "#core/ws/events.ts";
import { replyText } from "#features/chats/prompt.ts";
import {
  deleteFiredOnce,
  disableExpired,
  failRunning,
  finishHook,
  findFireReply,
  findRoutine,
  listAllRoutines,
  markFired,
  type RoutineRow,
  setLastStatus,
  setNextAt,
} from "./routines.repository.ts";
import { formatTime, nextCronRun } from "./schedule.ts";
import { webhookText } from "./webhook.ts";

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
};

type Fire = {
  hookBotId?: string;
  routineId: string;
  deferredRemoval?: { onceAt: Date; botId: string };
  // `dispatch` 返回之前是 `undefined`：这期间做完的任务先放在 `early`。
  open?: Set<string>;
  early: EndedFireRun[];
  failed: boolean;
  partial: boolean;
  cancelled: boolean;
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
  // 例行任务 id → 它现在的定时器。
  const timers = new Map<string, { at: number; cancel: () => void }>();
  const fires = new Map<string, Fire>();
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

  // 按现在的配置算下一次触发的时间，存进 `next_at` 并排上定时器。`after` 是从哪个时刻之后算，默认是现在。
  async function reschedule(
    row: RoutineRow,
    timezone: string,
    after = clock.now(),
  ): Promise<number | undefined> {
    disarm(row.id);
    let next: number | undefined;
    if (row.enabled && !stopped) {
      if (row.cron) next = nextCronRun(row.cron, row.timezone ?? timezone, after);
      else if (row.onceAt && row.onceAt.getTime() > after) next = row.onceAt.getTime();
    }
    if ((row.nextAt?.getTime() ?? undefined) !== next) {
      const nextAt = next === undefined ? null : new Date(next);
      await setNextAt(db, row.id, nextAt);
      row.nextAt = nextAt;
    }
    if (next !== undefined) arm(row.id, next);
    return next;
  }

  async function onTimer(id: string, at: number) {
    try {
      const row = await findRoutine(db, id);
      // 已经被删（含 Bot、机器被删时的级联删除）或停用了：定时器已经从 `timers` 里拿掉，不再排。
      if (!row || !row.enabled) return;
      if (row.onceAt) {
        const fireId = await startFire(row.id, "schedule");
        // 删除定义会级联撤销设备权限。有授权的任务等本次执行结束后再删，期间仍允许所有者撤销。
        if (fireId && (await usesScheduledGrant(db, id))) {
          const active = fires.get(fireId);
          if (active) {
            active.deferredRemoval = { onceAt: row.onceAt, botId: row.botId };
            await setNextAt(db, id, null);
            changed(row.botId);
            return;
          }
        }
        await deleteFiredOnce(db, row.id, row.onceAt);
        changed(row.botId);
        return;
      }
      try {
        await startFire(row.id, "schedule");
      } finally {
        // 触发出错也要排下一次，否则这条 cron 要等 server 重启才会再触发。
        const fresh = await findRoutine(db, id);
        // 触发期间被改过的话，改的时候已经重新排过了，不再覆盖。
        if (fresh && !timers.has(id)) {
          await reschedule(fresh, await deps.defaultTimezone(), Math.max(at, clock.now()));
          changed(fresh.botId);
        }
      }
    } catch (error) {
      console.error(`例行任务 ${id} 到点触发出错：`, error);
    }
  }

  // ---- 触发 ----

  async function setStatus(fireId: string, status: RunStatus) {
    const botId = await setLastStatus(db, fireId, status === "lost" ? "running" : status);
    if (botId !== undefined) changed(botId);
  }

  function settle(fire: Fire, run: EndedFireRun) {
    fire.open?.delete(run.id);
    if (run.status === "partial") fire.partial = true;
    if (run.status === "failed") fire.failed = true;
    if (run.status === "cancelled") fire.cancelled = true;
  }

  function finishIfDone(fireId: string, fire: Fire) {
    if (!fire.open) return;
    if (fire.open.size > 0) {
      if (fire.failed)
        enqueue(`更新例行任务 ${fire.routineId} 的状态`, () => setStatus(fireId, "failed"));
      return;
    }
    fires.delete(fireId);
    const remove = fire.deferredRemoval;
    if (remove) {
      enqueue(`删除已结束的一次性任务 ${fire.routineId}`, async () => {
        await deleteFiredOnce(db, fire.routineId, remove.onceAt);
        changed(remove.botId);
      });
      return;
    }
    const status: FinalStatus = fire.failed
      ? "failed"
      : fire.cancelled
        ? "cancelled"
        : fire.partial
          ? "partial"
          : "succeeded";
    enqueue(`更新例行任务 ${fire.routineId} 的状态`, async () => {
      if (fire.hookBotId) {
        const reply = await findFireReply(db, { fireId, botId: fire.hookBotId });
        await finishHook(db, fireId, status, reply ? replyText(reply.parts, reply.status) : null);
      }
      await setStatus(fireId, status);
    });
  }

  deps.onEnded((run) => {
    if (!run.fireId) return;
    const fire = fires.get(run.fireId);
    if (!fire) return;
    if (!fire.open) return void fire.early.push(run);
    settle(fire, run);
    finishIfDone(run.fireId, fire);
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

  async function fireNow(
    id: string,
    via: Via,
    request?: HookRequest & { eventId: string },
  ): Promise<string | undefined> {
    const row = await findRoutine(db, id);
    if (!row) return undefined;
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
    const fireId = request?.eventId ?? randomUUID();
    const given = await handoff(row, timezone);
    await markFired(db, id, { at: new Date(clock.now()), fireId });
    changed(row.botId);

    const fire: Fire = {
      ...(request && { hookBotId: row.botId }),
      routineId: id,
      early: [],
      partial: false,
      failed: false,
      cancelled: false,
    };
    fires.set(fireId, fire);
    let dispatched: FireDispatched | undefined;
    try {
      dispatched = await deps.dispatch({
        chatId: row.channelId,
        author: { kind: "routine", id, botId: row.botId, name: row.name, via },
        text: request ? webhookText(instruction, request) : instruction,
        mentionsIn: row.instruction,
        routineRevision: row.revision,
        fireId,
        sessionId: randomUUID(),
        steer: false,
        ...(given && { handoff: given }),
      });
    } catch (error) {
      console.error(`例行任务 ${id} 触发时出错：`, error);
      dispatched = undefined;
    }
    fire.open = new Set();
    if (!dispatched) fire.failed = true;
    for (const woken of dispatched?.woken ?? []) {
      if (woken.outcome === "started" && woken.runId) fire.open.add(woken.runId);
      else if (woken.outcome !== "steered") fire.failed = true;
    }
    for (const run of fire.early) settle(fire, run);
    finishIfDone(fireId, fire);
    return fireId;
  }

  // 触发一条一条来，见文件开头。
  function startFire(
    id: string,
    via: Via,
    request?: HookRequest & { eventId: string },
  ): Promise<string | undefined> {
    const result = fireTurn.then(() => fireNow(id, via, request));
    fireTurn = result.catch(() => {});
    return result;
  }

  return {
    /** 现在的时刻（毫秒），从时钟取。 */
    now: (): number => clock.now(),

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
    fire: startFire,

    /**
     * server 启动时调用一次：把库里启用的例行任务排上定时，`next_at` 从现在往后重算（停着的时候错过的不补）；
     * 一次性的时间已经过了的停用；上次进程退出时还是 `running` 的结果改成 `failed`（那些任务已被 `runs.recover` 标成失败）。
     */
    async start(): Promise<void> {
      await failRunning(db);
      await disableExpired(db, new Date(clock.now()));
      const timezone = await deps.defaultTimezone();
      for (const row of await listAllRoutines(db)) await reschedule(row, timezone);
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
      await fireTurn;
      await writes;
    },
  };
}
