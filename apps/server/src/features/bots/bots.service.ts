/**
 * Bot 的业务规则（PRD N-3、N-4、D1）：列出、新建、编辑（含换机器）、删除，写成功后往网页发事件。
 * 请求体的写法已经由 routes 用 `@minibot/protocol/api` 里的 schema 校验过；这里判断要看模型目录、hub 或数据库才知道的事。
 *
 * - 名称全团队唯一、不区分大小写，由数据库的唯一索引判定（`bots.repository.ts`），不另外先查一遍。
 * - `model` 要是已接入的 provider 的模型；不写（新建）或写 `null`（编辑）就是用团队的默认模型，数据库里存空。
 *   只在请求体里带了 `model` 时检查：选好之后它的 provider 被退出了，Bot 的模型不变，改名、改职责说明不受影响。
 * - `thinking`（思考强度）不看它选的模型支不支持思考：不支持时值照旧存下，由派发（`features/chats/dispatch.service.ts`）在下发任务时决定带不带。
 * - 新建时在同一个事务里建好它自己的对话。删除时先停掉它执行中的任务并等它们的回复存完，对话、任务、例行任务由外键级联删除，
 *   它在群聊里说过的话留着（那些消息不再有对应的任务）。
 * - `running` 来自 hub，Bot 记忆由 `features/machines/persist.service.ts` 在任务结束时写入，这里只读。
 * - 换机器排在派发的队列里执行（`runs.exclusive`）：判断「它有没有正在执行的任务」和改 `machine_id` 之间，
 *   不会有消息按旧的机器开出任务；在这之后排到的消息按新的机器处理。有任务在执行时 409，请求里别的字段也不改。
 *   换成功后在它自己的对话里替它发一条只有 `machine-changed` 一段的消息，不唤醒它；改 `bots` 表和插这条消息在同一个事务里。
 *   写的机器和现在的一样时不算换，不发这一行。会话的接续在 `features/chats/history.service.ts` 里按「Bot + 会话 + 机器」判断，这里不用管。
 */
import type { Bot, CreateBotBody, UpdateBotBody } from "@minibot/protocol/api";
import type { Db } from "#core/db/client.ts";
import { AppError } from "#core/errors.ts";
import type { Hub } from "#core/hub/hub.ts";
import { type Models, modelProblem } from "#core/llm/llm.ts";
import type { Events } from "#core/ws/events.ts";
import type { MessagesService } from "#features/chats/messages.service.ts";
import { presentBot } from "./bots.presenter.ts";
import {
  botExists,
  deleteBot,
  findBot,
  findMachineName,
  findPlacement,
  insertBot,
  insertBotChat,
  listBots,
  updateBot,
} from "./bots.repository.ts";

/** Bot 这一层要用的东西。后三项是别的功能的动作（对话的 `runs`、连接的 `connections`），由 `app.ts` 交进来。 */
export type BotsServiceDeps = {
  db: Db;
  /** 机器是否在线、Bot 是否在执行、停掉 Bot 的任务。 */
  hub: Hub;
  /** 往网页发 `changed` 事件。 */
  events: Events;
  /** 判断一个 `provider/id` 现在能不能选。 */
  models: Models;
  /** 替 Bot 发换机器的那一行。 */
  messages: MessagesService;
  /** 排进派发的队列执行（`runs.exclusive`）：和派发消息一条一条来。 */
  exclusive: <T>(work: () => Promise<T>) => Promise<T>;
  /** 等被停掉的任务把回复存完（`runs.settled`）。 */
  settled: () => Promise<void>;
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
    return presentBot(found.bot, { chatId: found.chatId, running: runningBots().has(id) });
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
      return rows.map(({ bot, chatId }) =>
        presentBot(bot, { chatId, running: running.has(bot.id) }),
      );
    },

    /**
     * 新建一个 Bot 和它自己的对话（同一个事务），发 `changed: bots` 和 `changed: chats`。
     * @throws 模型不能选时 `invalid`；重名时 `conflict`；机器不存在时 `not-found`。这时什么都没建
     */
    async create(body: CreateBotBody): Promise<Bot> {
      if (body.model !== undefined) await checkModel(body.model);
      const id = await db.transaction(async (tx) => {
        const botId = await insertBot(tx, {
          name: body.name,
          machineId: body.machineId,
          prompt: body.prompt,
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
     * 资料库能按 Bot 现名搜索，改名后另发 `changed: deliverables`。换了机器另外发那一行的 `message`。
     * @param memberId 发起的成员，记在换机器的那一行里
     * @throws 模型不能选时 `invalid`；没有这个 Bot、要换到的机器不存在时 `not-found`；
     *   重名、换机器时它正在执行任务时 `conflict`。出错时什么都没改
     */
    async update(id: string, body: UpdateBotBody, memberId: string): Promise<Bot> {
      if (body.model !== undefined && body.model !== null) await checkModel(body.model);
      const result = await deps.exclusive(async () => {
        const current = await findPlacement(db, id);
        if (!current) throw new AppError("not-found", "没有这个 Bot");
        const { machineId, ...rest } = body;
        const moving = machineId !== undefined && machineId !== current.machineId;
        if (moving && hub.running().some((job) => job.botId === id))
          throw new AppError("conflict", "它正在执行任务，等它做完或者先停止，再换机器");
        let machine: string | undefined;
        if (moving && machineId !== null) {
          machine = await findMachineName(db, machineId);
          if (machine === undefined) throw new AppError("not-found", "没有这台机器");
        }
        const changes = moving ? { ...rest, machineId } : rest;
        if (Object.keys(changes).length === 0) return { changed: false };
        const note = await db.transaction(async (tx) => {
          if (!(await updateBot(tx, id, changes))) throw new AppError("not-found", "没有这个 Bot");
          if (!moving) return undefined;
          return messages.write(tx, {
            chatId: current.chatId,
            botId: id,
            part: { kind: "machine-changed", memberId, ...(machine !== undefined && { machine }) },
          });
        });
        return {
          changed: true,
          renamed: rest.name !== undefined && rest.name !== current.name,
          note,
        };
      });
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
      if (!(await botExists(db, id))) throw new AppError("not-found", "没有这个 Bot");
      hub.stopBot(id);
      await deps.settled();
      await deleteBot(db, id);
      await deps.onRemoved?.(id);
      await deps.pruneConnections();
      events.publish({ type: "changed", resource: "bots" });
      events.publish({ type: "changed", resource: "chats" });
      events.publish({ type: "changed", resource: "skills" });
      events.publish({ type: "changed", resource: "deliverables" });
    },
  };
}
