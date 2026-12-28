/**
 * 对话这一层（PRD C-1）：列出对话及当前成员的未读状态（D3），创建和编辑群聊设置，确认和删除群聊。
 * Bot 自己的对话不在这里建，也不能在这里删，随 Bot 新建和删除（`features/bots/`）。取消息、发消息在 `messages.service.ts`、`runs.service.ts`。
 *
 * - 群聊的名称可以重名：群聊用 id 区分，没有哪里按名称找它。
 * - 删除群聊：先停掉在这里执行的任务并等它们写完库（和删除 Bot 一样），再删例行任务和群聊。
 *   例行任务经 `removeRoutine` 删：外键的级联也会删掉它们，但那样定时器还排着，要等到点才发现。
 */
import type { Chat, ChatImpact, CreateChatBody, UpdateChatBody } from "@minibot/protocol/api";
import type { Db, Executor } from "#core/db/client.ts";
import { revokeDestinations } from "#features/devices/operations.repository.ts";
import { AppError } from "#core/errors.ts";
import type { Hub } from "#core/hub/hub.ts";
import type { Events } from "#core/ws/events.ts";
import { presentChat, presentImpact } from "./chats.presenter.ts";
import {
  type ChatRow,
  chatBotNames,
  countMessages,
  deleteChat,
  findChat,
  insertGroupChat,
  listChats,
  lockChat,
  lockChatBots,
  replaceGroupMembers,
  routinesInChat,
  updateGroupChat,
} from "./chats.repository.ts";
import type { ReadsService } from "./reads.service.ts";
import { runningRunIds } from "./runs.repository.ts";

/** 对话这一层要用的东西。最后一项是例行任务的 `routines.remove`，由 `app.ts` 交进来。 */
export type ChatsServiceDeps = {
  db: Db;
  forProject: (tx: Executor, user: string, id: string) => Promise<void>;
  /** 停掉在群聊里执行的任务。 */
  hub: Hub;
  /** 往网页发 `changed: chats`。 */
  events: Events;
  /** 每条对话的未读状态。 */
  reads: ReadsService;
  /** 等被停掉的任务把回复存完（`runs.settled`）。 */
  settled: () => Promise<void>;
  /** 成员变更或删除不能与派发交错。 */
  exclusive<T>(work: () => Promise<T>): Promise<T>;
  /** 删一条例行任务，连同排着的定时（`routines.remove`）。 */
  removeRoutine: (id: string) => Promise<unknown>;
};

/** 对话这一层，见 `createChatsService`。 */
export type ChatsService = ReturnType<typeof createChatsService>;

/** 当前对话是否允许指定 Bot 接收成员消息。调用方另行确认 Bot 还存在。 */
export function chatAllowsBot(
  chat: Pick<ChatRow, "botId" | "memberBotIds" | "restrictBots">,
  botId: string,
): boolean {
  if (chat.botId !== null) return chat.botId === botId;
  return !chat.restrictBots || chat.memberBotIds.includes(botId);
}

async function lockSettingsBots(tx: Executor, body: UpdateChatBody, chatId?: string) {
  const ids = [...(body.memberBotIds ?? []), ...(body.leadBotId != null ? [body.leadBotId] : [])];
  return lockChatBots(tx, ids, chatId);
}

function validateGroupSettings(
  body: UpdateChatBody,
  found: Set<string>,
  memberBotIds: string[] | undefined,
  leadBotId: string | null,
): void {
  if (body.memberBotIds?.some((id) => !found.has(id)))
    throw new AppError("invalid", "群成员中有不存在的 Bot");
  if (body.leadBotId != null && !found.has(body.leadBotId))
    throw new AppError("invalid", "负责人 Bot 不存在");
  if (leadBotId !== null && memberBotIds !== undefined && !memberBotIds.includes(leadBotId))
    throw new AppError("invalid", "负责人必须是群成员");
}

/** 创建对话这一层。一个 server 进程只建一个（`app.ts`）。 */
export function createChatsService(deps: ChatsServiceDeps) {
  const { db, hub, events, reads } = deps;

  // 确认这是一个群聊：不存在、是 Bot 自己的对话时抛错。
  async function groupChat(id: string): Promise<void> {
    const chat = await findChat(db, id);
    if (!chat || chat.parentId) throw new AppError("not-found", "没有这个群聊");
    if (chat.botId !== null)
      throw new AppError(
        "conflict",
        "Bot 自己的对话不能删除，它跟着 Bot 走。要删掉它，就删除这个 Bot",
      );
  }

  return {
    /** 全部对话，按新建的先后，带着这个成员的未读状态。 */
    async list(memberId: string): Promise<Chat[]> {
      // 任务结束事件先于最后一次写库，侧栏收到事件立刻来取时也要能看到最终摘要。
      await deps.settled();
      const rows = await listChats(db);
      const states = await reads.states(memberId);
      // 两次查询之间新建的对话不在 `states` 里，按还没有消息算。
      return rows.map((row) => presentChat(row, states.get(row.id) ?? { unread: false }));
    },

    /**
     * 从当前对话查出可接收派单的 Bot，只返回仍存在的 id 和名称。群聊按成员名单过滤，Bot 自己的对话只返回它。
     * @returns 没有这个对话时为 `undefined`，没有可用 Bot 时为空数组
     */
    async eligibleBots(chatId: string): Promise<{ id: string; name: string }[] | undefined> {
      return db.transaction(
        async (tx) => {
          const chat = await findChat(tx, chatId);
          if (!chat) return undefined;
          return (await chatBotNames(tx)).filter((bot) => chatAllowsBot(chat, bot.id));
        },
        { isolationLevel: "repeatable read", accessMode: "read only" },
      );
    },

    /**
     * 建一个群聊，发 `changed: chats`。
     * @param memberId 建它的成员
     */
    async create(body: CreateChatBody, memberId: string): Promise<Chat> {
      const memberBotIds = body.memberBotIds ?? [];
      const leadBotId = body.leadBotId ?? null;
      const id = await db.transaction(async (tx) => {
        if (body.projectId) await deps.forProject(tx, memberId, body.projectId);
        const found = await lockSettingsBots(tx, body);
        validateGroupSettings(
          body,
          found,
          memberBotIds.length ? memberBotIds : undefined,
          leadBotId,
        );
        const chatId = await insertGroupChat(tx, {
          name: body.name,
          projectId: body.projectId,
          createdBy: memberId,
          leadBotId,
        });
        await replaceGroupMembers(tx, chatId, memberBotIds);
        return chatId;
      });
      events.publish({ type: "changed", resource: "chats" });
      return presentChat(
        {
          id,
          botId: null,
          name: body.name,
          memberBotIds,
          restrictBots: memberBotIds.length > 0,
          leadBotId,
          lastMessageAt: null,
        },
        { unread: false },
      );
    },

    /**
     * 部分更新群聊设置，以更新后的成员范围检查负责人。若移出了负责人，须同时清除或改设负责人。
     * 成功后发 `changed: chats`，返回带当前成员未读状态的对话。
     */
    async update(id: string, body: UpdateChatBody, memberId: string): Promise<Chat> {
      return deps.exclusive(async () => {
        let row;
        do {
          row = await db.transaction(async (tx) => {
            const replacingMembers = body.memberBotIds !== undefined;
            // 删除负责人要同时清理成员行和对话行，替换成员前先锁住当前负责人，避免和删除互相等锁。
            const found = await lockSettingsBots(tx, body, replacingMembers ? id : undefined);
            await lockChat(tx, id);
            const current = await findChat(tx, id);
            if (!current || current.parentId) throw new AppError("not-found", "没有这个群聊");
            if (current.botId !== null)
              throw new AppError("conflict", "Bot 自己的对话不能编辑群聊设置");
            // 等对话锁时另一请求换了负责人，重新按 Bot、对话的顺序加锁。
            if (replacingMembers && current.leadBotId !== null && !found.has(current.leadBotId))
              return undefined;
            const restricted =
              body.memberBotIds === undefined ? current.restrictBots : body.memberBotIds.length > 0;
            const memberBotIds = restricted
              ? (body.memberBotIds ?? current.memberBotIds)
              : undefined;
            const leadBotId = body.leadBotId === undefined ? current.leadBotId : body.leadBotId;
            validateGroupSettings(body, found, memberBotIds, leadBotId);
            await updateGroupChat(tx, id, { name: body.name, leadBotId: body.leadBotId });
            if (body.memberBotIds !== undefined) {
              await replaceGroupMembers(tx, id, body.memberBotIds);
              if (body.memberBotIds.length)
                await revokeDestinations(tx, { chatId: id, allowed: body.memberBotIds });
            }
            const [updated] = await listChats(tx, id);
            return updated!;
          });
        } while (row === undefined);
        events.publish({ type: "changed", resource: "chats" });
        if (body.memberBotIds !== undefined && row.memberBotIds.length) {
          const active = await runningRunIds(db, id);
          hub.stopJobs(
            active.filter((jobId) => {
              const current = hub.job(jobId);
              return current && !chatAllowsBot(row, current.botId);
            }),
          );
        }
        const states = await reads.states(memberId, id);
        return presentChat(row, states.get(id) ?? { unread: false });
      });
    },

    /**
     * 删除一个群聊会一起删掉什么：里面的消息条数，和把结果发到这里的例行任务。
     * @throws 没有这个群聊时 `AppError("not-found", …)`；是 Bot 自己的对话时 `AppError("conflict", …)`
     */
    async impact(id: string): Promise<ChatImpact> {
      await groupChat(id);
      return presentImpact(await countMessages(db, id), await routinesInChat(db, id));
    },

    /**
     * 删除一个群聊：停掉在这里执行的任务并等它们写完库，删掉把结果发到这里的例行任务，再删群聊（消息、任务随之级联删除）。
     * 发 `changed: chats`。
     * @throws 同 `impact`
     */
    async remove(id: string): Promise<void> {
      await deps.exclusive(async () => {
        await groupChat(id);
        hub.stopJobs(await runningRunIds(db, id));
        await deps.settled();
        for (const routine of await routinesInChat(db, id)) await deps.removeRoutine(routine.id);
        await deleteChat(db, id);
        events.publish({ type: "changed", resource: "chats" });
      });
    },
  };
}
