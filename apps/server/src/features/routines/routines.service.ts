/**
 * 例行任务（PRD 4.6）的业务规则：Bot 用 `routine` 工具新建、修改、查看、删除自己名下的例行任务；网页上查看、启用停用、删除、
 * 立即触发；webhook 的入口；团队默认时区改了之后重排。定时器和触发流程在 `scheduler.service.ts`，这里改了配置就让它重排。
 * 改动之后往网页发 `changed: routines`（带所属的 Bot）。
 *
 * 几个不明显的选择：
 * - 同一个 Bot 名下的名称不能重复（不区分大小写）：模型和成员都靠名称认例行任务，模型在调用结果不确定时重试也不会建出两条一样的。
 * - Bot 拿到的 webhook 链接里的 server 地址：设了 `MINIBOT_URL` 就用它；没设时用最近一次登录的网页请求推断出的地址
 *   （`noteServerUrl`），server 启动后还没有网页访问过时用 `fallbackUrl`（`http://localhost:<端口>`）。
 *   网页上看到的链接按那次请求推断（routes 传进来的 `base`）。
 */
import { randomBytes } from "node:crypto";
import type { RoutineArgs, RoutineSchedule } from "@minibot/protocol";
import type {
  Routine,
  CreateHook,
  HookRequest,
  HookFilter,
  HookResult,
} from "@minibot/protocol/api";
import type { Db } from "#core/db/client.ts";
import { AppError } from "#core/errors.ts";
import type { CallSource } from "#core/hub/hub.ts";
import type { Events } from "#core/ws/events.ts";
import { parseTimezone } from "#features/settings/timezone.ts";
import { presentHookEvent, presentRoutine } from "./routines.presenter.ts";
import {
  botExists,
  botChannel,
  finishHook,
  recordHook,
  recentHooks,
  replaySource,
  deleteRoutine,
  findBotRoutine,
  findChat,
  findHookTarget,
  findRoutine,
  findRunChat,
  findSameName,
  insertRoutine,
  listAllRoutines,
  listBotRoutines,
  type RoutineChat,
  type RoutineRow,
  updateRoutine,
} from "./routines.repository.ts";
import { checkCron, cronText, parseAt } from "./schedule.ts";
import type { Scheduler } from "./scheduler.service.ts";
import { matchesHook } from "./webhook.ts";

const NAME_MAX = 60;
const INSTRUCTION_MAX = 20_000;

/**
 * 给 Bot 看的一条例行任务：接口里的 `Routine`（webhook 链接按 Bot 拿到的地址拼），加上生效的时区、它是不是团队默认时区、
 * 发到的对话是谁的（对话已经不在了时没有 `chat`）。
 */
export type BotRoutine = {
  routine: Routine;
  timezone: string;
  defaultTimezone: boolean;
  chat?: RoutineChat | undefined;
};

/** `update` 这次改了什么，按改动的先后：名称、指令、去掉了定时、定时、开了 webhook、关掉了 webhook。 */
export type RoutineEdit =
  | "name"
  | "instruction"
  | "schedule-removed"
  | "schedule"
  | "webhook-on"
  | "webhook-off";

/** 例行任务这一层要用的东西。 */
export type RoutinesServiceDeps = {
  db: Db;
  /** 往网页发 `changed: routines`。 */
  events: Events;
  /** 定时和触发（`scheduler.service.ts`）。 */
  scheduler: Scheduler;
  /** 从所有者授权和当前连接计算可公开的设备依赖。 */
  summarizeDevices?: (botId: string, rows: Routine[]) => Promise<void>;
  /** 定义变化后立即取消在途请求，更新个人授权列表。 */
  routineChanged?: (id: string) => void;
  /** 团队默认时区（设置里的 `defaultTimezone`），由 `app.ts` 接上。 */
  defaultTimezone: () => Promise<string>;
  /** 环境变量 `MINIBOT_URL` 的值，没设时是 `undefined`。 */
  serverUrl: string | undefined;
  /** 还不知道网页用什么地址访问 server 时，Bot 拿到的 webhook 链接用的地址。 */
  fallbackUrl: string;
};

function checkName(raw: string): string {
  const name = raw.trim();
  if (name === "") throw new AppError("invalid", "name 不能是空的");
  if (name.length > NAME_MAX) throw new AppError("invalid", `name 不能超过 ${NAME_MAX} 个字符`);
  if (/\p{Cc}/u.test(name)) throw new AppError("invalid", "name 要写在一行里");
  return name;
}

function checkInstruction(raw: string): string {
  const instruction = raw.trim();
  if (instruction.length > INSTRUCTION_MAX)
    throw new AppError("invalid", `instruction 不能超过 ${INSTRUCTION_MAX} 个字符`);
  return instruction;
}

const newToken = () => randomBytes(24).toString("base64url");

/** 例行任务这一层，见 `createRoutinesService`。 */
export type RoutinesService = ReturnType<typeof createRoutinesService>;

/** 创建例行任务这一层。一个 server 进程只建一个（`app.ts`）。 */
export function createRoutinesService(deps: RoutinesServiceDeps) {
  const { db, events, scheduler, serverUrl } = deps;
  let notedUrl: string | undefined;

  const changed = (botId: string) =>
    events.publish({ type: "changed", resource: "routines", botId });
  const baseUrl = () => serverUrl ?? notedUrl ?? deps.fallbackUrl;

  // 给 Bot 看的一条例行任务，见 `BotRoutine`。
  async function forBot(row: RoutineRow, timezone: string): Promise<BotRoutine> {
    return {
      routine: presentRoutine(row, { timezone, base: baseUrl() }),
      timezone: row.timezone ?? timezone,
      defaultTimezone: !row.timezone,
      chat: await findChat(db, row.channelId),
    };
  }

  // webhook 链接里的随机串对应的例行任务，没有时抛 404。
  async function hookTarget(token: string) {
    const target = await findHookTarget(db, token);
    if (!target) throw new AppError("not-found", "没有这个 webhook");
    return target;
  }

  async function assertUniqueName(botId: string, name: string, except?: string) {
    const same = await findSameName(db, botId, name);
    if (same !== undefined && same !== except)
      throw new AppError(
        "conflict",
        `你名下已经有一条叫「${name}」的例行任务（id ${same}）。要改它就用 update；要另建一条就换一个名称`,
      );
  }

  // 校验定时触发的参数。返回要写进库的几列。
  function checkSchedule(schedule: RoutineSchedule, defaultZone: string) {
    let timezone: string | null = null;
    if (schedule.timezone !== undefined) {
      const zone = parseTimezone(schedule.timezone.trim());
      if (!zone)
        throw new AppError(
          "invalid",
          `时区「${schedule.timezone}」不存在。要写 IANA 时区名，例如 Asia/Shanghai；成员没有特别说明时不要写 timezone，会用团队默认时区（现在是 ${defaultZone}）`,
        );
      timezone = zone;
    }
    const zone = timezone ?? defaultZone;
    const now = scheduler.now();
    if (schedule.cron !== undefined) {
      const cron = checkCron(schedule.cron, zone, now);
      return { cron, cronText: cronText(cron), onceAt: null, timezone };
    }
    return {
      cron: null,
      cronText: null,
      onceAt: new Date(parseAt(schedule.at, zone, now)),
      timezone,
    };
  }

  async function ownRoutine(botId: string, id: string): Promise<RoutineRow> {
    const row = await findBotRoutine(db, botId, id.trim());
    if (!row)
      throw new AppError(
        "not-found",
        `你名下没有 id 为「${id}」的例行任务。先用 list 查看你名下的例行任务和它们的 id`,
      );
    return row;
  }

  async function receive(
    target: RoutineRow,
    request: HookRequest,
    replayOf?: string,
  ): Promise<HookResult> {
    const matched = matchesHook(request, target.hookFilter);
    const eventId = await recordHook(db, {
      routineId: target.id,
      request,
      replayOf: replayOf ?? null,
      status: !target.enabled ? "failed" : matched ? "running" : "filtered",
    });
    if (!target.enabled) throw new AppError("conflict", "这条例行任务已经停用，这次调用没有触发");
    if (!matched) return { filtered: true };
    try {
      const fireId = await scheduler.fire(target.id, "webhook", { ...request, eventId });
      if (!fireId) throw new AppError("not-found", "没有这个 webhook");
      return { fireId };
    } catch (error) {
      await finishHook(db, eventId, "failed", null);
      throw error;
    }
  }

  async function saveHook(row: RoutineRow | undefined, base: string) {
    if (!row) throw new AppError("not-found", "没有这条例行任务");
    deps.routineChanged?.(row.id);
    changed(row.botId);
    return presentRoutine(row, { base, timezone: await deps.defaultTimezone() });
  }

  return {
    // ---- Bot 的 `routine` 工具 ----

    /**
     * 在 `source.botId` 名下新建一条例行任务，发到 `source.jobId` 这次任务所在的对话（PRD R-2），排上定时，发 `changed: routines`。
     * @returns 新建的这一条，带着算好的下次触发时间
     * @throws 参数不对（名称、指令、cron、at、时区、没有触发方式）时 `invalid`；名称重复时 `conflict`；
     *   找不到这次任务所在的对话时 `not-found`。原因是给模型看的，写明了怎么改
     */
    async create(
      source: CallSource,
      args: Extract<RoutineArgs, { action: "create" }>,
    ): Promise<BotRoutine> {
      const channelId = await findRunChat(db, source.jobId);
      if (channelId === undefined)
        throw new AppError("not-found", "server 找不到这次任务所在的对话，没有创建");
      const name = checkName(args.name);
      const instruction = checkInstruction(args.instruction);
      const timezone = await deps.defaultTimezone();
      const when = args.schedule ? checkSchedule(args.schedule, timezone) : undefined;
      if (!when && !args.webhook)
        throw new AppError(
          "invalid",
          "至少要有一种触发方式：写 cron 或 at，或者把 webhook 设为 true",
        );
      await assertUniqueName(source.botId, name);
      const row = await insertRoutine(db, {
        botId: source.botId,
        name,
        instruction,
        channelId,
        ...when,
        webhookToken: args.webhook ? newToken() : null,
      });
      await scheduler.reschedule(row, timezone);
      changed(source.botId);
      return forBot(row, timezone);
    },

    /**
     * 改 `source.botId` 名下的一条例行任务，只改写了的字段；有改动时重排定时、发 `changed: routines`。
     * @returns 改完之后的这一条，和这次改了什么（没有需要改的地方时是空的）
     * @throws 不是它名下的、没有这一条时 `not-found`；名称重复时 `conflict`；参数不对、改完没有任何触发方式时 `invalid`。
     *   出错时什么都没改
     */
    async update(
      source: CallSource,
      args: Extract<RoutineArgs, { action: "update" }>,
    ): Promise<{ routine: BotRoutine; edits: RoutineEdit[] }> {
      const row = await ownRoutine(source.botId, args.id);
      const timezone = await deps.defaultTimezone();
      const changes: Partial<RoutineRow> = {};
      const edits: RoutineEdit[] = [];
      if (args.name !== undefined) {
        const name = checkName(args.name);
        await assertUniqueName(source.botId, name, row.id);
        changes.name = name;
        edits.push("name");
      }
      if (args.instruction !== undefined) {
        changes.instruction = checkInstruction(args.instruction);
        edits.push("instruction");
      }
      if (args.schedule === null) {
        Object.assign(changes, { cron: null, cronText: null, onceAt: null, timezone: null });
        if (row.cron || row.onceAt) edits.push("schedule-removed");
      } else if (args.schedule !== undefined) {
        Object.assign(changes, checkSchedule(args.schedule, timezone));
        edits.push("schedule");
      }
      if (args.webhook === true && !row.webhookToken) {
        changes.webhookToken = newToken();
        edits.push("webhook-on");
      } else if (args.webhook === false && row.webhookToken) {
        changes.webhookToken = null;
        changes.hookFilter = null;
        edits.push("webhook-off");
      }
      const next: RoutineRow = { ...row, ...changes };
      if (!next.cron && !next.onceAt && !next.webhookToken)
        throw new AppError(
          "invalid",
          "改完之后就没有任何触发方式了，没有修改。要保留 webhook 就不要写 webhook: false；要保留定时就不要写 removeSchedule；要停掉这条例行任务就用 delete",
        );
      if (Object.keys(changes).length > 0) {
        const saved = await updateRoutine(db, row.id, changes);
        if (!saved) throw new AppError("not-found", "没有这条例行任务");
        Object.assign(next, saved);
        deps.routineChanged?.(row.id);
        await scheduler.reschedule(next, timezone);
        changed(source.botId);
      }
      return { routine: await forBot(next, timezone), edits };
    },

    /** 这个 Bot 名下的全部例行任务，按创建的先后排，给 Bot 看。 */
    async listForBot(botId: string): Promise<BotRoutine[]> {
      const rows = await listBotRoutines(db, botId);
      if (rows.length === 0) return [];
      const timezone = await deps.defaultTimezone();
      return Promise.all(rows.map((row) => forBot(row, timezone)));
    },

    /**
     * 删掉 `source.botId` 名下的一条例行任务并清掉它的定时器，发 `changed: routines`。
     * @returns 删掉的那一条：id、名称、有没有 webhook（链接随之失效）
     * @throws 不是它名下的、没有这一条时 `not-found`
     */
    async removeForBot(
      source: CallSource,
      id: string,
    ): Promise<{ id: string; name: string; webhook: boolean }> {
      const row = await ownRoutine(source.botId, id);
      scheduler.disarm(row.id);
      await deleteRoutine(db, row.id);
      deps.routineChanged?.(row.id);
      changed(source.botId);
      return { id: row.id, name: row.name, webhook: Boolean(row.webhookToken) };
    },

    // ---- 网页和 webhook ----

    /**
     * 一个 Bot 名下的例行任务，按创建的先后排。
     * @param base 拼 webhook 链接用的 server 地址
     * @throws 没有这个 Bot 时 `not-found`
     */
    async list(botId: string, base: string): Promise<Routine[]> {
      if (!(await botExists(db, botId))) throw new AppError("not-found", "没有这个 Bot");
      const rows = await listBotRoutines(db, botId);
      const timezone = await deps.defaultTimezone();
      const result = rows.map((row) => ({
        ...presentRoutine(row, { timezone, base }),
        ...(row.document && { document: row.document }),
      }));
      await deps.summarizeDevices?.(botId, result);
      return result;
    },

    /**
     * 启用或停用（PRD R-7）。停用时清掉定时器和 `next_at`；启用时重新排上。变化后发 `changed: routines`。
     * @param base 拼 webhook 链接用的 server 地址
     * @returns 改完之后的例行任务；`missing` 是没有这一条；`expired` 是要启用的是一条一次性的、时间已经过了、又没有 webhook 的
     *   （启用了也永远不会触发），没有改。这两种由 routes 换成 404、409
     */
    async setEnabled(
      id: string,
      enabled: boolean,
      base: string,
    ): Promise<Routine | "missing" | "expired"> {
      const row = await findRoutine(db, id);
      if (!row) return "missing";
      if (enabled && row.onceAt && row.onceAt.getTime() <= scheduler.now() && !row.webhookToken)
        return "expired";
      const timezone = await deps.defaultTimezone();
      if (row.enabled !== enabled) {
        const saved = await updateRoutine(db, id, { enabled });
        if (!saved) return "missing";
        Object.assign(row, saved);
        deps.routineChanged?.(id);
        await scheduler.reschedule(row, timezone);
        changed(row.botId);
      }
      const routine = presentRoutine(row, { timezone, base });
      await deps.summarizeDevices?.(row.botId, [routine]);
      return routine;
    },

    /**
     * 删除一条例行任务并清掉它的定时器，发 `changed: routines`。删群聊时也用它删发到那里的例行任务：
     * 外键的级联也会删掉它们，但那样定时器还排着，要等到点才发现。
     * @returns 有没有这一条
     */
    async remove(id: string): Promise<boolean> {
      scheduler.disarm(id);
      const botId = await deleteRoutine(db, id);
      if (botId === undefined) return false;
      deps.routineChanged?.(id);
      changed(botId);
      return true;
    },

    /**
     * 成员在网页上立即触发一次（`via` 是 `manual`），停用的也可以。和到点触发走同一段代码，一次性的不会因此被删。
     * 返回时指令已经发出、Bot 已经唤醒，还没做完。
     * @returns 这次的触发标记
     * @throws 没有这一条时 `not-found`
     */
    async trigger(id: string): Promise<string> {
      const fireId = await scheduler.fire(id, "manual");
      if (!fireId) throw new AppError("not-found", "没有这条例行任务");
      return fireId;
    },

    /**
     * 认 webhook 链接里的随机串，不触发。和 `hook` 的第一步一样，单独拿出来是为了能在读请求的正文之前调用。
     * @throws 没有这个随机串时 `not-found`
     */
    async checkHook(token: string): Promise<void> {
      await hookTarget(token);
    },

    /** 已开通的入口和可选的定时任务共用一份列表。 */
    async triggers(base: string) {
      const timezone = await deps.defaultTimezone();
      return (await listAllRoutines(db)).map((row) => presentRoutine(row, { base, timezone }));
    },
    /** 已有任务保留原定时和对话，直接选择 Bot 时新建只用 webhook 的任务。 */
    async createHook(body: CreateHook, base: string) {
      const config = { webhookToken: newToken(), hookFilter: body.filter };
      if ("routineId" in body) {
        const row = await findRoutine(db, body.routineId);
        if (!row) throw new AppError("not-found", "没有这条例行任务");
        if (row.webhookToken) throw new AppError("conflict", "这条例行任务已有 Webhook");
        return saveHook(await updateRoutine(db, row.id, config), base);
      }
      const channelId = await botChannel(db, body.botId);
      if (!channelId) throw new AppError("not-found", "没有这个 Bot");
      const name = checkName(body.name);
      await assertUniqueName(body.botId, name);
      return saveHook(
        await insertRoutine(db, {
          ...config,
          botId: body.botId,
          channelId,
          name,
          instruction: body.instruction,
        }),
        base,
      );
    },
    /** 改规则后重放和新请求都按新规则处理。 */
    async filterHook(id: string, filter: HookFilter, base: string) {
      if (!(await findRoutine(db, id))?.webhookToken)
        throw new AppError("not-found", "没有这个 webhook");
      return saveHook(await updateRoutine(db, id, { hookFilter: filter }), base);
    },
    /** 返回最近的请求，最新的在前。 */
    async history(id: string) {
      return (await recentHooks(db, id)).map(presentHookEvent);
    },
    /** 重放不会修改原记录，也不能指定另一个目标。 */
    async replay(id: string) {
      const source = await replaySource(db, id);
      if (!source?.target.webhookToken) throw new AppError("not-found", "找不到原来的触发器");
      return receive(source.target, source.request, id);
    },
    /** 过滤未命中时只写历史，命中后返回对话中的触发标记。 */
    async hook(token: string, request: HookRequest) {
      return receive(await hookTarget(token), request);
    },

    /**
     * 团队默认时区改了之后调用：没写时区的例行任务按新时区重算下次触发时间，并给它们所属的 Bot 各发一次 `changed: routines`。
     */
    async timezoneChanged(revised: readonly string[]): Promise<void> {
      for (const id of revised) deps.routineChanged?.(id);
      const timezone = await deps.defaultTimezone();
      const rows = await listAllRoutines(db);
      const touched = new Set<string>();
      for (const row of rows) {
        if (row.timezone !== null) continue;
        await scheduler.reschedule(row, timezone);
        touched.add(row.botId);
      }
      for (const botId of touched) changed(botId);
    },

    /**
     * 记下网页访问 server 用的地址，没设 `MINIBOT_URL` 时 Bot 拿到的 webhook 链接用它。接口层在每次登录过的请求里调用。
     * @param url `resolveServerUrl` 的结果
     */
    noteServerUrl(url: string): void {
      notedUrl = url;
    },

    // ---- 定时器的开始、停止和测试用的查询，转给 `scheduler.service.ts` ----

    /** 见 `Scheduler.start`：server 启动时调用一次，把库里的例行任务排上定时。 */
    start: (): Promise<void> => scheduler.start(),

    /** 见 `Scheduler.stop`：清掉全部定时器，之后不再排新的。 */
    stop: (): void => scheduler.stop(),

    /** 见 `Scheduler.scheduled`：现在排着的定时器，测试用。 */
    scheduled: (): Map<string, number> => scheduler.scheduled(),

    /** 见 `Scheduler.settled`：等已经开始的到点触发和状态写入都做完，测试用。 */
    settled: (): Promise<void> => scheduler.settled(),
  };
}
