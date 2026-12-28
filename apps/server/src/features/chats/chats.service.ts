/**
 * 对话这一层（PRD C-1）：列出对话及当前成员的未读状态（D3），创建和编辑群聊设置，确认和删除群聊。
 * Bot 自己的对话不在这里建，也不能在这里删，随 Bot 新建和删除（`features/bots/`）。取消息、发消息在 `messages.service.ts`、`runs.service.ts`。
 *
 * - 群聊的名称可以重名：群聊用 id 区分，没有哪里按名称找它。
 * - 删除群聊：先停掉在这里执行的任务并等它们写完库（和删除 Bot 一样），再删例行任务和群聊。
 *   例行任务经 `removeRoutine` 删：外键的级联也会删掉它们，但那样定时器还排着，要等到点才发现。
 */
import { isDeepStrictEqual } from "node:util";
import {
  type Chat,
  type ChatImpact,
  type CreateChatBody,
  type ExpectedChatSettings,
  findMentions,
  type GroupMention,
  resolveMentions,
  type UpdateChatBody,
} from "@minibot/protocol/api";
import type { Db, Executor } from "#core/db/client.ts";
import { revokeDestinations } from "#features/devices/operations.repository.ts";
import { AppError } from "#core/errors.ts";
import type { Hub } from "#core/hub/hub.ts";
import type { Events } from "#core/ws/events.ts";
import { presentChat, presentImpact } from "./chats.presenter.ts";
import {
  type ChatRow,
  chatBotNames,
  chatUserNames,
  countMessages,
  deleteChat,
  findChat,
  insertGroupChat,
  listChats,
  lockChat,
  lockChatBots,
  lockChatUsers,
  replaceChatUsers,
  replaceGroupMembers,
  routinesInChat,
  setChatUser,
  updateGroupChat,
} from "./chats.repository.ts";
import type { ReadsService } from "./reads.service.ts";
import { upsertRead } from "./reads.repository.ts";
import { runningRunIds } from "./runs.repository.ts";

/** 对话这一层要用的东西。最后一项是例行任务的 `routines.remove`，由 `app.ts` 交进来。 */
export type ChatsServiceDeps = {
  preserveUsage: (tx: Executor, target: { chatId: string }) => Promise<void>;
  db: Db;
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
  /** 名单已更新且在途工作已停止，在同一把派发锁内检查待回报的协作。 */
  checkHandoffs?: (chatId: string) => Promise<void>;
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

/** 单聊全员都可发言。群聊指定名单时查参与者，全员时排除自行退出的成员。 */
export function chatAllowsMember(chat: ChatRow, memberId: string): boolean {
  return chat.botId !== null || chat.restrictUsers === chat.userIds.includes(memberId);
}

/** 例行任务只认指令中的 Bot 名。单聊固定交给所属 Bot，群聊先按全团队匹配再核对名单。 */
export function routineMentions(chat: ChatRow, text: string, bots: { id: string; name: string }[]) {
  return chat.botId === null
    ? findMentions(text, bots).filter((id) => chatAllowsBot(chat, id))
    : [];
}

/** 保存指令和核对旧指令时只查名称与群名单，避免依赖工作环境的在线状态。 */
export async function currentRoutineMentions(db: Executor, chatId: string, text: string) {
  if (!text.includes("@")) return [];
  const chat = await findChat(db, chatId);
  if (!chat || chat.botId !== null) return [];
  return routineMentions(chat, text, await chatBotNames(db));
}

/**
 * 按当前群聊名单校验正文中的全部点名。旧客户端只发文字时也认人名和 Bot 名。
 * @param bots 团队全部 Bot，点名了群外 Bot 时整条消息拒绝
 * @throws 传入的编号、名称、位置或顺序与正文不符时抛出参数错误
 */
export async function resolveGroupMentions(
  db: Db,
  chat: ChatRow,
  text: string,
  bots: readonly { id: string; name: string }[],
  mentions?: readonly GroupMention[],
): Promise<GroupMention[]> {
  const people = text.includes("@")
    ? (await chatUserNames(db)).filter(({ id }) => chatAllowsMember(chat, id))
    : [];
  const resolved = resolveMentions(text, bots, people, mentions);
  for (const item of resolved) {
    if (item.kind === "bot" && !chatAllowsBot(chat, item.id)) {
      const bot = bots.find(({ id }) => id === item.id)!;
      throw new AppError("invalid", `Bot「${bot.name}」不在这个群聊里`);
    }
  }
  if (mentions && !isDeepStrictEqual(mentions, resolved))
    throw new AppError("invalid", "提及与正文或群成员不符，请重新选择");
  return resolved;
}

// 只有旧请求用空数组表示全部，指定范围的空数组表示群里没有 Bot。
function selectedBots(body: UpdateChatBody, current?: ChatRow): string[] | undefined {
  if (body.botScope === "all") return undefined;
  if (body.botScope === "selected") return body.memberBotIds ?? current?.memberBotIds ?? [];
  return body.memberBotIds?.length ? body.memberBotIds : undefined;
}

function validateSettingsUsers(ids: string[], found: string[]) {
  if (found.length !== ids.length) throw new AppError("invalid", "群成员中有不存在的成员");
}

// 全员范围按设置本身比较。新账号和新 Bot 自动加入，仍可按原设置保存。
function checkExpectedSettings(current: ChatRow, expected: ExpectedChatSettings | undefined) {
  if (!expected) return;
  const actual: Required<ExpectedChatSettings> = {
    name: current.name ?? "",
    memberBotIds: current.restrictBots ? current.memberBotIds : null,
    memberUserIds: current.restrictUsers ? current.userIds : null,
    excludedUserIds: current.restrictUsers ? [] : current.userIds,
    leadBotId: current.leadBotId,
    autoReply: current.autoReply,
  };
  for (const key of Object.keys(actual) as (keyof ExpectedChatSettings)[]) {
    if (expected[key] !== undefined && !isDeepStrictEqual(expected[key], actual[key]))
      throw new AppError("conflict", "群聊设置已变更，请刷新后核对再保存");
  }
}

async function editableGroup(tx: Executor, id: string): Promise<ChatRow> {
  await lockChat(tx, id);
  const current = await findChat(tx, id);
  if (!current) throw new AppError("not-found", "没有这个群聊");
  if (current.botId !== null) throw new AppError("conflict", "Bot 自己的对话不能编辑群聊设置");
  return current;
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
  autoReply: boolean,
): void {
  if (body.memberBotIds?.some((id) => !found.has(id)))
    throw new AppError("invalid", "群成员中有不存在的 Bot");
  if (body.leadBotId != null && !found.has(body.leadBotId))
    throw new AppError("invalid", "负责人 Bot 不存在");
  if (leadBotId !== null && memberBotIds !== undefined && !memberBotIds.includes(leadBotId))
    throw new AppError("invalid", "负责人必须是群成员");
  if (leadBotId !== null && autoReply)
    throw new AppError("invalid", "自动接话和固定负责人只能选一种");
}

/** 创建对话这一层。一个 server 进程只建一个（`app.ts`）。 */
export function createChatsService(deps: ChatsServiceDeps) {
  const { db, hub, events, reads } = deps;

  // 确认这是一个群聊：不存在、是 Bot 自己的对话时抛错。
  async function groupChat(id: string): Promise<void> {
    const chat = await findChat(db, id);
    if (!chat) throw new AppError("not-found", "没有这个群聊");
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
      const memberBotIds = selectedBots(body);
      const memberUserIds = body.memberUserIds && [...new Set([...body.memberUserIds, memberId])];
      const leadBotId = body.leadBotId ?? null;
      const autoReply = body.autoReply ?? false;
      const row = await db.transaction(async (tx) => {
        const found = await lockSettingsBots(tx, body);
        validateGroupSettings(body, found, memberBotIds, leadBotId, autoReply);
        const users = memberUserIds ?? [memberId];
        validateSettingsUsers(users, await lockChatUsers(tx, users));
        const chatId = await insertGroupChat(tx, {
          name: body.name,
          createdBy: memberId,
          leadBotId,
          autoReply,
          restrictBots: memberBotIds !== undefined,
          restrictUsers: memberUserIds !== undefined,
        });
        if (memberBotIds?.length) await replaceGroupMembers(tx, chatId, memberBotIds);
        if (memberUserIds) await replaceChatUsers(tx, chatId, memberUserIds);
        const [created] = await listChats(tx, chatId);
        return created!;
      });
      events.publish({ type: "changed", resource: "chats" });
      return presentChat(row, { unread: false });
    },

    /** 只增减当前成员，重复加入不清除未读。提交后通知全队刷新群名单。 */
    async membership(id: string, memberId: string, joined: boolean): Promise<Chat> {
      return deps.exclusive(async () => {
        const result = await db.transaction(async (tx) => {
          validateSettingsUsers([memberId], await lockChatUsers(tx, [memberId]));
          const current = await editableGroup(tx, id);
          const changed = chatAllowsMember(current, memberId) !== joined;
          if (changed) {
            await setChatUser(tx, id, memberId, current.restrictUsers === joined);
            if (joined) await upsertRead(tx, [memberId], id);
          }
          const [updated] = await listChats(tx, id);
          return { row: updated!, changed };
        });
        if (result.changed) events.publish({ type: "changed", resource: "chats" });
        const states = await reads.states(memberId, id);
        return presentChat(result.row, states.get(id) ?? { unread: false });
      });
    },

    /**
     * 部分更新群聊设置，以更新后的成员范围检查负责人。若移出了负责人，须同时清除或改设负责人。
     * 成功后发 `changed: chats`，返回带当前成员未读状态的对话。
     * @throws `expected` 里的原设置已变更时抛出冲突错误，不改名单或停止任务
     */
    async update(id: string, body: UpdateChatBody, memberId: string): Promise<Chat> {
      return deps.exclusive(async () => {
        const replacingMembers = body.memberBotIds !== undefined || body.botScope !== undefined;
        let row;
        do {
          row = await db.transaction(async (tx) => {
            // 删除负责人要同时清理成员行和对话行，替换成员前先锁住当前负责人，避免和删除互相等锁。
            const found = await lockSettingsBots(tx, body, replacingMembers ? id : undefined);
            const people =
              body.memberUserIds === undefined
                ? undefined
                : await lockChatUsers(tx, body.memberUserIds ?? undefined);
            const current = await editableGroup(tx, id);
            checkExpectedSettings(current, body.expected);
            if (people && body.memberUserIds) validateSettingsUsers(body.memberUserIds, people);
            // 等对话锁时另一请求换了负责人，重新按 Bot、对话的顺序加锁。
            if (replacingMembers && current.leadBotId !== null && !found.has(current.leadBotId))
              return undefined;
            const memberBotIds = replacingMembers
              ? selectedBots(body, current)
              : current.restrictBots
                ? current.memberBotIds
                : undefined;
            const leadBotId = body.leadBotId === undefined ? current.leadBotId : body.leadBotId;
            validateGroupSettings(
              body,
              found,
              memberBotIds,
              leadBotId,
              body.autoReply ?? current.autoReply,
            );
            await updateGroupChat(tx, id, {
              name: body.name,
              leadBotId: body.leadBotId,
              autoReply: body.autoReply,
              restrictBots: replacingMembers ? memberBotIds !== undefined : undefined,
              restrictUsers: people ? body.memberUserIds !== null : undefined,
            });
            if (people) {
              await replaceChatUsers(tx, id, body.memberUserIds ?? []);
              await upsertRead(
                tx,
                people.filter((userId) => !chatAllowsMember(current, userId)),
                id,
              );
            }
            if (replacingMembers) {
              // 仅切换到指定范围时沿用已存的名单，不把并发删除的 Bot 插回去。
              if (body.memberBotIds !== undefined || body.botScope === "all")
                await replaceGroupMembers(tx, id, memberBotIds ?? []);
              if (memberBotIds !== undefined)
                await revokeDestinations(tx, { chatId: id, allowed: memberBotIds });
            }
            const [updated] = await listChats(tx, id);
            return updated!;
          });
        } while (row === undefined);
        events.publish({ type: "changed", resource: "chats" });
        if (replacingMembers && row.restrictBots) {
          const active = await runningRunIds(db, id);
          hub.stopJobs(
            active.filter((jobId) => {
              const current = hub.job(jobId);
              return current && !chatAllowsBot(row, current.botId);
            }),
          );
          await deps.checkHandoffs?.(id);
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
        await db.transaction(async (tx) => {
          await deps.preserveUsage(tx, { chatId: id });
          await deleteChat(tx, id);
        });
        events.publish({ type: "changed", resource: "chats" });
      });
    },
  };
}
