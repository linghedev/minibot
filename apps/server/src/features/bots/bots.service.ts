/**
 * Bot 的业务规则（PRD N-3、N-4、D1）：列出、新建、编辑（含更换工作环境）、删除，写成功后往网页发事件。
 * 请求体的写法已经由 routes 用 `@minibot/protocol/api` 里的 schema 校验过；这里判断要看模型目录、hub 或数据库才知道的事。
 *
 * - 名称全团队唯一、不区分大小写，由数据库的唯一索引判定（`bots.repository.ts`），不另外先查一遍。
 * - `model` 要是已接入的 provider 的模型；不写（新建）或写 `null`（编辑）就是用团队的默认模型，数据库里存空。
 *   只在请求体里带了 `model` 时检查：选好之后它的 provider 被退出了，Bot 的模型不变，改名、改职责说明不受影响。
 * - `thinking`（思考强度）不看它选的模型支不支持思考：不支持时值照旧存下，由派发（`features/chats/dispatch.service.ts`）在下发任务时决定带不带。
 * - 新建时在同一个事务里建好它自己的对话。删除时先停掉它执行中的任务并等它们的回复存完，对话、任务、例行任务由外键级联删除，
 *   它在群聊里说过的话留着（那些消息不再有对应的任务）。
 * - `running` 来自 hub，Bot 记忆由 `features/machines/persist.service.ts` 在任务结束时写入，这里只读。
 * - 更换工作环境排在派发的队列里执行（`runs.exclusive`）：判断「它有没有正在执行的任务」和改 `machine_id` 之间，
 *   不会有消息按原环境开出任务。切换后的任务使用新环境。有任务在执行时返回 409，请求里别的字段也不改。
 *   换成功后在它自己的对话里替它发一条只有 `machine-changed` 一段的消息，不唤醒它；改 `bots` 表和插这条消息在同一个事务里。
 *   重复选择当前工作环境不写消息。会话接续由 `history.service.ts` 按 Bot、会话和实际承载环境判断。
 */
import type { Bot, CreateBotBody, UpdateBotBody } from "@minibot/protocol/api";
import type { Db, Executor } from "#core/db/client.ts";
import { AppError } from "#core/errors.ts";
import type { Hub } from "#core/hub/hub.ts";
import { type Models, modelProblem } from "#core/llm/llm.ts";
import type { Events } from "#core/ws/events.ts";
import type { MessagesService } from "#features/chats/messages.service.ts";
import { revokeDestinations } from "#features/devices/operations.repository.ts";
import { presentBot } from "./bots.presenter.ts";
import {
  botExists,
  deleteBot,
  findBot,
  findHostMachineId,
  findPlacement,
  insertBot,
  insertBotChat,
  listBots,
  lockHostBotCreated,
  lockWorkspaceCandidate,
  updateBot,
} from "./bots.repository.ts";
import { botWorkspace } from "./workspace.service.ts";

async function eligibleMachineName(tx: Executor, machineId: string): Promise<string> {
  const machine = await lockWorkspaceCandidate(tx, machineId);
  if (!machine) throw new AppError("not-found", "这个工作环境不存在，请刷新后重试");
  if (!machine.workspace)
    throw new AppError("invalid", "原工作环境尚未授权，请刷新后在高级设置中选择已授权的工作环境");
  return machine.name;
}

/** Bot 这一层要用的东西。后三项是别的功能的动作（对话的 `runs`、连接的 `connections`），由 `app.ts` 交进来。 */
export type BotsServiceDeps = {
  preserveUsage: (tx: Executor, target: { botId: string }) => Promise<void>;
  db: Db;
  /** 机器是否在线、Bot 是否在执行、停掉 Bot 的任务。 */
  hub: Hub;
  /** 往网页发 `changed` 事件。 */
  events: Events;
  /** 判断一个 `provider/id` 现在能不能选。 */
  models: Models;
  /** 发布工作环境变更消息。 */
  messages: MessagesService;
  /** 排进派发的队列执行（`runs.exclusive`）：和派发消息一条一条来。 */
  exclusive: <T>(work: () => Promise<T>) => Promise<T>;
  /** 等被停掉的任务把回复存完（`runs.settled`）。 */
  settled: () => Promise<void>;
  /** 已经收到的记忆全部写入主本后才允许切换工作环境。 */
  memorySettled: () => Promise<void>;
  /** 在模型或工作环境变更提交后停止依赖已撤销授权的操作。 */
  grantsRevoked: (ids: readonly string[]) => void;
  /** 删 Bot 之后断开它自己的连接（`connections.prune`）。 */
  pruneConnections: () => Promise<void>;
  /** 保留团队文档，移除维护者并标记待核对的执行请求。 */
  onRemoved?: (id: string) => Promise<void>;
};

/** Bot 这一层，见 `createBotsService`。 */
export type BotsService = ReturnType<typeof createBotsService>;

/** 创建 Bot 这一层。一个 server 进程只建一个（`app.ts`）。 */
export function createBotsService(deps: BotsServiceDeps) {
  const { db, hub, events, models, messages } = deps;

  const runningBots = () => new Set(hub.running().map((job) => job.botId));

  // 返回给网页的那个 Bot：新建、编辑之后都按库里现在的样子返回。
  async function botById(id: string): Promise<Bot> {
    const found = await findBot(db, id);
    if (!found) throw new AppError("not-found", "没有这个 Bot");
    return presentBot(found.bot, {
      chatId: found.chatId,
      running: runningBots().has(id),
      workspace: botWorkspace(found.bot, found.machineWorkspace, hub),
    });
  }

  // 模型现在能不能选：server 上有这个模型，而且它的 provider 已经接入（PRD M-3）。
  async function checkModel(ref: string): Promise<void> {
    const problem = await modelProblem(models, ref);
    if (problem) throw new AppError("invalid", problem);
  }

  return {
    /** 全部 Bot，按新建的先后。`running` 按 hub 里现在执行中的任务算。 */
    async list(): Promise<Bot[]> {
      const rows = await listBots(db);
      const running = runningBots();
      return rows.map(({ bot, chatId, machineWorkspace }) =>
        presentBot(bot, {
          chatId,
          running: running.has(bot.id),
          workspace: botWorkspace(bot, machineWorkspace, hub),
        }),
      );
    },

    /**
     * 新建一个 Bot 和它自己的对话（同一个事务），发 `changed: bots` 和 `changed: chats`。
     * 省略工作环境时由服务端分配，默认环境尚未接入时保留分配意图。
     * @throws 模型或指定环境不能选时 `invalid`，重名时 `conflict`，环境不存在时 `not-found`。失败时不留记录。
     */
    async create(body: CreateBotBody): Promise<Bot> {
      if (body.model !== undefined) await checkModel(body.model);
      const id = await db.transaction(async (tx) => {
        let machineId = body.machineId;
        if (machineId === undefined) {
          // 默认分配与主机首次接入共用这把锁，接入后不能留下刚创建但漏分配的 Bot。
          await lockHostBotCreated(tx);
          machineId = await findHostMachineId(tx);
        } else {
          await eligibleMachineName(tx, machineId);
        }
        const botId = await insertBot(tx, {
          name: body.name,
          machineId,
          workspaceAssignment: machineId === undefined ? "default" : "assigned",
          prompt: body.prompt ?? "",
          model: body.model,
          avatarShape: body.avatar?.shape,
          avatarColor: body.avatar?.color,
        });
        await insertBotChat(tx, botId);
        return botId;
      });
      events.publish({ type: "changed", resource: "bots" });
      events.publish({ type: "changed", resource: "chats" });
      return botById(id);
    },

    /**
     * 改一个 Bot：只改写了的字段，一个都没写时什么都不做、不发事件。改了就发 `changed: bots`。
     * 资料库能按 Bot 现名搜索，改名后另发 `changed: deliverables`。更换工作环境另外发 `message`。
     * @param memberId 发起的成员，记录在工作环境变更消息中
     * @throws 模型或环境不能选时 `invalid`。找不到 Bot 或目标环境时 `not-found`。
     *   重名、执行期间更换环境或目标已离线时 `conflict`。出错时什么都没改
     */
    async update(id: string, body: UpdateBotBody, memberId: string): Promise<Bot> {
      if (body.model !== undefined && body.model !== null) await checkModel(body.model);
      const result = await deps.exclusive(async () => {
        const current = await findPlacement(db, id);
        if (!current) throw new AppError("not-found", "没有这个 Bot");
        const { machineId, ...rest } = body;
        const moving = machineId !== undefined && machineId !== current.machineId;
        if (moving && hub.running().some((job) => job.botId === id))
          throw new AppError("conflict", "它正在执行任务，请等任务结束后再更换工作环境");
        // 任务可能已经结束，记忆仍在排队写库。先保存它，再使旧分配的补报失效。
        if (moving) await deps.memorySettled();
        const checkTarget = () => {
          if (moving && !hub.isOnline(machineId))
            throw new AppError("conflict", "目标工作环境已离线，请刷新后重新选择");
        };
        const changes = moving
          ? { ...rest, machineId, workspaceAssignment: "assigned" as const }
          : rest;
        return db.transaction(async (tx) => {
          const machine =
            machineId === undefined ? undefined : await eligibleMachineName(tx, machineId);
          checkTarget();
          if (Object.keys(changes).length === 0) return { changed: false };
          if (!(await updateBot(tx, id, changes))) throw new AppError("not-found", "没有这个 Bot");
          const revoked =
            moving || (rest.model !== undefined && rest.model !== current.model)
              ? await revokeDestinations(tx, { botId: id })
              : [];
          const note = moving
            ? await messages.write(tx, {
                chatId: current.chatId,
                botId: id,
                part: {
                  kind: "machine-changed",
                  memberId,
                  ...(machine !== undefined && { machine }),
                },
              })
            : undefined;
          // 写入分配、撤销授权和记录变更消息期间也可能断线。提交前再查一次，失败时整笔回滚。
          checkTarget();
          return {
            changed: true,
            renamed: rest.name !== undefined && rest.name !== current.name,
            revoked,
            note,
          };
        });
      });
      if (result.revoked) deps.grantsRevoked(result.revoked);
      if (result.changed) events.publish({ type: "changed", resource: "bots" });
      if (result.renamed) events.publish({ type: "changed", resource: "deliverables" });
      if (result.note) messages.publish(result.note);
      return botById(id);
    },

    /**
     * 删一个 Bot：先停掉它执行中的任务、等回复存完，再删；之后断开它自己的连接（D5），
     * 通知网页重取 Bot、对话、技能和成果。成果仍在，指向 Bot 自己对话的链接已失效。
     * @throws 没有这个 Bot 时 `not-found`
     */
    async remove(id: string): Promise<void> {
      // 任务提交后才登记到 hub。和派发共用队列，避免漏停正在交接的任务。
      await deps.exclusive(async () => {
        if (!(await botExists(db, id))) throw new AppError("not-found", "没有这个 Bot");
        hub.stopBot(id);
        // 只等回复落库。任务结束的监听函数可能排入新的派发，不能在这里等它们。
        await deps.settled();
        await db.transaction(async (tx) => {
          await deps.preserveUsage(tx, { botId: id });
          await deleteBot(tx, id);
        });
      });
      await deps.onRemoved?.(id);
      await deps.pruneConnections();
      events.publish({ type: "changed", resource: "bots" });
      events.publish({ type: "changed", resource: "chats" });
      events.publish({ type: "changed", resource: "skills" });
      events.publish({ type: "changed", resource: "deliverables" });
    },
  };
}
