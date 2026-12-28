/**
 * 未读（D3）这一层：每个成员在每条对话上读到哪里、有没有未读，标记已读，成功后给这个成员的全部连接发 `read` 事件。
 * 对话列表（`chats.service.ts`）用 `states` 带出每条对话的未读状态；成员自己发了消息之后（`runs.service.ts`）用 `markSent` 标成读到了那条。
 * 「一条消息的时间」怎么算、怎么比较，见 `reads.repository.ts`。
 *
 * 标记已读之前先等任务的写库队列排空（`settled`）：任务结束时网页先收到 `run` 事件、server 后写库，网页随即标记已读的话，
 * 要看到写完的 `ended_at`。成员被删、对话被删时，`chat_reads` 的行由外键级联删掉；读到的消息被删时 `message_id` 置空，`read_at` 照旧有效。
 */
import type { Message, ReadState } from "@minibot/protocol/api";
import type { Db } from "#core/db/client.ts";
import { AppError } from "#core/errors.ts";
import type { Events } from "#core/ws/events.ts";
import { presentReadState } from "./chats.presenter.ts";
import { chatExists } from "./chats.repository.ts";
import { messageInChat } from "./messages.repository.ts";
import { readStateRows, unreadSummary, upsertRead } from "./reads.repository.ts";
import { receiptRows, recordSeen } from "./reads.repository.ts";

/** 未读这一层，见 `createReadsService`。 */
export type ReadsService = ReturnType<typeof createReadsService>;

/**
 * 创建未读这一层。一个 server 进程只建一个（`app.ts`）。
 * @param deps `events` 用来发 `read` 事件；`settled` 等到任务的写库队列里已经排着的都执行完（`live-runs.ts` 的 `settled`）
 */
export function createReadsService(deps: { db: Db; events: Events; settled: () => Promise<void> }) {
  const { db, events } = deps;

  async function states(memberId: string, chatId?: string): Promise<Map<string, ReadState>> {
    const rows = await readStateRows(db, memberId, chatId);
    return new Map(rows.map((row) => [row.chatId, presentReadState(row)]));
  }

  // 标成读到 `messageId` 那条，发 `read` 事件。还从没读过（没有 `readAt`）时不发：`read` 事件的 `readAt` 必须有值。
  async function mark(memberId: string, chatId: string, messageId: string): Promise<ReadState> {
    await upsertRead(db, memberId, chatId, messageId);
    const state = (await states(memberId, chatId)).get(chatId) ?? { unread: false };
    if (state.readAt !== undefined)
      events.publishToMember(memberId, {
        type: "read",
        chatId,
        ...state,
        readAt: state.readAt,
      });
    return state;
  }

  return {
    /**
     * 一个成员在每条对话（或只在 `chatId` 这一条）上的未读状态，一条 SQL 查完。
     * @returns 对话 id 到未读状态；不存在的对话不在里面
     */
    states,
    receipts(memberId: string, chatId: string) {
      return receiptRows(db, memberId, chatId);
    },
    async seen(memberId: string, chatId: string, ids: string[]) {
      if (await recordSeen(db, memberId, chatId, ids)) events.publish({ type: "receipts", chatId });
    },

    /** 等待任务结束时间落库后再统计，避免刚收到结束事件时漏掉回复。 */
    async summary(memberId: string, chatId: string) {
      if (!(await chatExists(db, chatId))) throw new AppError("not-found", "没有这个对话");
      await deps.settled();
      return unreadSummary(db, memberId, chatId);
    },

    /**
     * 成员打开对话时标记已读：读到这个对话里的 `messageId` 那条（含），只往后推。成功后发 `read` 事件。
     * @returns 标记之后这个成员在这条对话上的未读状态
     * @throws 没有这个对话时 `AppError("not-found", "没有这个对话")`；消息不在这个对话里时 `AppError("invalid", …)`
     */
    async mark(memberId: string, chatId: string, messageId: string): Promise<ReadState> {
      if (!(await chatExists(db, chatId))) throw new AppError("not-found", "没有这个对话");
      if (!(await messageInChat(db, messageId, chatId)))
        throw new AppError("invalid", "messageId 不是这个对话里的消息");
      await deps.settled();
      return mark(memberId, chatId, messageId);
    },

    /** 发消息的人读到了自己这条：标成读到它，发 `read` 事件。不等写库队列。 */
    async markSent(memberId: string, message: Message): Promise<void> {
      await mark(memberId, message.chatId, message.id);
    },
  };
}
