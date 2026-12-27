/**
 * 对话这一层（PRD C-1）：列出每个 Bot 自己的对话和全部群聊（带着当前成员的未读状态，D3），建群聊，删除群聊前的确认和删除。
 * Bot 自己的对话不在这里建，也不能在这里删，随 Bot 新建和删除（`features/bots/`）。取消息、发消息在 `messages.service.ts`、`runs.service.ts`。
 *
 * - 群聊的名称可以重名：群聊用 id 区分，没有哪里按名称找它。
 * - 删除群聊：先停掉在这里执行的任务并等它们写完库（和删除 Bot 一样），再删例行任务和群聊。
 *   例行任务经 `removeRoutine` 删：外键的级联也会删掉它们，但那样定时器还排着，要等到点才发现。
 */
import type { Chat, ChatImpact, CreateChatBody } from "@minibot/protocol/api";
import type { Db } from "#core/db/client.ts";
import { AppError } from "#core/errors.ts";
import type { Hub } from "#core/hub/hub.ts";
import type { Events } from "#core/ws/events.ts";
import { presentChat, presentImpact } from "./chats.presenter.ts";
import {
  countMessages,
  deleteChat,
  findChat,
  insertGroupChat,
  listChats,
  routinesInChat,
} from "./chats.repository.ts";
import type { ReadsService } from "./reads.service.ts";
import { runningRunIds } from "./runs.repository.ts";

/** 对话这一层要用的东西。最后一项是例行任务的 `routines.remove`，由 `app.ts` 交进来。 */
export type ChatsServiceDeps = {
  db: Db;
  /** 停掉在群聊里执行的任务。 */
  hub: Hub;
  /** 往网页发 `changed: chats`。 */
  events: Events;
  /** 每条对话的未读状态。 */
  reads: ReadsService;
  /** 等被停掉的任务把回复存完（`runs.settled`）。 */
  settled: () => Promise<void>;
  /** 删一条例行任务，连同排着的定时（`routines.remove`）。 */
  removeRoutine: (id: string) => Promise<unknown>;
};

/** 对话这一层，见 `createChatsService`。 */
export type ChatsService = ReturnType<typeof createChatsService>;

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
     * 建一个群聊，发 `changed: chats`。
     * @param memberId 建它的成员
     */
    async create(body: CreateChatBody, memberId: string): Promise<Chat> {
      const id = await insertGroupChat(db, { name: body.name, createdBy: memberId });
      events.publish({ type: "changed", resource: "chats" });
      return presentChat(
        { id, botId: null, name: body.name, lastMessageAt: null },
        { unread: false },
      );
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
      await groupChat(id);
      hub.stopJobs(await runningRunIds(db, id));
      await deps.settled();
      for (const routine of await routinesInChat(db, id)) await deps.removeRoutine(routine.id);
      await deleteChat(db, id);
      events.publish({ type: "changed", resource: "chats" });
    },
  };
}
