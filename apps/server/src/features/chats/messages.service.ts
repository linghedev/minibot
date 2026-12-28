/**
 * 消息这一层：存消息、分页取消息，以及 server 替 Bot 在对话里发一条只有一段的消息（不唤醒任何 Bot）。
 * - 存消息（`store`）：成员发的、例行任务触发时发的那条，连同附件；唤醒 Bot 是任务那边的事（`runs.service.ts`），它先调这里存下消息。
 * - 替 Bot 发的消息（`say`、`write`）：Bot 换机器的事件行（`bots.service.ts`）、填了凭证之后去连的结果（连接）、Bot 没执行时的说明（任务）。
 * - 取消息（`page`）：执行中的回复以内存里的为准（`live-runs.ts`）。
 * 写库在 `messages.repository.ts`，转成接口类型在 `messages.presenter.ts`，附件经 `features/files/` 的附件这一层。
 */
import {
  type InboxUpdate,
  forwardContent,
  type ForwardMessageBody,
  messageReference,
  messageText,
  type Branch,
  type OpenBranch,
  type MessageReference,
  type ReviseMessageBody,
  type SetPinBody,
  type TaskDeviceTarget,
  type Author,
  type Message,
  type ReactionBody,
  type MessagePage,
  type MessagesQuery,
  type Part,
  type SearchMessagesQuery,
  type MessageSearchPage,
} from "@minibot/protocol/api";
import type { Db, Executor } from "#core/db/client.ts";
import { AppError } from "#core/errors.ts";
import type { Events } from "#core/ws/events.ts";
import type { AttachmentsService } from "#features/files/attachments.service.ts";
import { listInbox, updateInbox, recordMentions } from "./inbox.repository.ts";
import { pageInputs } from "./history.repository.ts";
import {
  chatExists,
  insertBranch,
  resolveBranch,
  findChat,
  listChats,
} from "./chats.repository.ts";
import { forwardChats } from "./chats.repository.ts";
import type { LiveRuns } from "./live-runs.ts";
import { presentMessage, presentSearchHit } from "./messages.presenter.ts";
import {
  quoteSource,
  reviseMemberMessage,
  refreshReferences,
  setReaction,
  pageReactions,
  pinnedMessages,
  setMessagePin,
  insertMessage,
  latestMessages,
  type MessageRow,
  messageInChat,
  messagesByIds,
  searchMessageRows,
  type NewMessage,
} from "./messages.repository.ts";

/** 一页默认几条消息。 */
const PAGE_DEFAULT = 50;

/**
 * server 替 Bot 发的一条消息：发在哪个对话、替哪个 Bot、唯一的那一段。例行任务触发时带着它的触发标记 `fireId`。
 * 这样的消息没有任务（不是回复），作者是那个 Bot。
 */
export type BotNote = {
  chatId: string;
  botId: string;
  part: Part;
  reference?: MessageReference;
  fireId?: string | undefined;
};

/**
 * `store` 的参数：成员或例行任务发的一条消息。`text` 已经去掉了存不下的字符（`storable`）。
 * `attachments` 是附件的文件 id（D7），按显示的顺序，已经校验过。
 */
export type StoreInput = {
  stored?: ((tx: Executor, id: string) => Promise<void>) | undefined;
  consumeSchedule?: ((tx: Executor) => Promise<void>) | undefined;
  external?:
    | {
        source: NonNullable<Message["source"]>;
        stored: (tx: Executor, id: string) => Promise<void>;
      }
    | undefined;
  chatId: string;
  author: Exclude<Author, { kind: "bot" }>;
  text: string;
  replyTo?: string | undefined;
  clientMessageId?: string | undefined;
  deviceTargets?: TaskDeviceTarget[] | undefined;
  fireId?: string | undefined;
  attachments: readonly string[];
};

// 替 Bot 发的消息在 `messages` 表里的一行：没有任务，作者是那个 Bot。
const values = (note: BotNote): NewMessage => ({
  channelId: note.chatId,
  authorKind: "bot",
  authorId: note.botId,
  fireId: note.fireId,
  parts: [note.part],
  reference: note.reference,
});

/** 消息这一层，见 `createMessagesService`。 */
export type MessagesService = ReturnType<typeof createMessagesService>;

/**
 * 创建消息这一层。一个 server 进程只建一个（`app.ts`）。
 * @param deps `events` 用来发 `message` 事件；`live` 是执行中的任务，取消息时用它盖过库里的回复；`attachments` 存取消息的附件
 */
export function createMessagesService(deps: {
  db: Db;
  events: Events;
  live: LiveRuns;
  attachments: AttachmentsService;
}) {
  const { db, events, live, attachments } = deps;

  async function source(chatId: string, id: string) {
    const [row] = await messagesByIds(db, [id]);
    if (!row || row.message.channelId !== chatId)
      throw new AppError("invalid", "请选择当前对话里的消息");
    return live.message(row.message, row.run, (await attachments.of([id])).get(id));
  }

  return {
    inbox: (memberId: string) => listInbox(db, memberId),
    markInbox: (memberId: string, id: string, body: InboxUpdate) =>
      updateInbox(db, memberId, id, body),
    /** 分支按最近一条回复排序，没有回复的排在最后。 */
    async branches(parentId: string): Promise<Branch[]> {
      await live.settled();
      const rows = await listChats(db, undefined, parentId);
      return rows
        .flatMap((row) =>
          row.branchRoot
            ? [
                {
                  id: row.id,
                  name: row.name!,
                  root: row.branchRoot,
                  resolved: !!row.resolved,
                  ...(row.preview && { preview: row.preview }),
                  ...(row.lastMessageAt && { lastMessageAt: row.lastMessageAt.getTime() }),
                },
              ]
            : [],
        )
        .toSorted((a, b) => (b.lastMessageAt ?? 0) - (a.lastMessageAt ?? 0));
    },
    /** 固定开分支时可引用的内容，不把卡片和工具输出带进新会话。 */
    async openBranch(parentId: string, body: OpenBranch, memberId: string): Promise<Branch> {
      const root = messageReference(await source(parentId, body.messageId));
      const id = await insertBranch(db, parentId, root, body.name, memberId);
      events.publish({ type: "changed", resource: "chats" });
      return { id, name: body.name, root, resolved: false };
    },
    async resolve(id: string, resolved: boolean) {
      if (!(await resolveBranch(db, id, resolved))) throw new AppError("not-found", "没有这个分支");
      events.publish({ type: "changed", resource: "chats" });
    },
    /** 成员选定一条回复作为结论，写回时保留原消息引用，不再派发任务。 */
    async conclude(id: string, messageId: string, memberId: string) {
      const branch = await findChat(db, id);
      if (!branch?.parentId || !branch.branchRoot) throw new AppError("not-found", "没有这个分支");
      const reply = await source(id, messageId);
      const text = messageText(reply);
      if (!text || reply.run?.status === "running")
        throw new AppError("invalid", "请选择已有正文且已完成的回复");
      const row = await insertMessage(db, {
        channelId: branch.parentId,
        authorKind: "member",
        authorId: memberId,
        reference: { ...branch.branchRoot, branchId: id },
        parts: [{ kind: "text", text: "来自分支「" + branch.name + "」的结论\n\n" + text }],
      });
      const message = presentMessage(row);
      events.publish({ type: "message", message });
      return message;
    },
    /** 只广播实际变化，重复请求不产生事件。 */
    async react(messageId: string, memberId: string, body: ReactionBody) {
      const chatId = await db.transaction((tx) => setReaction(tx, messageId, memberId, body));
      if (chatId) events.publish({ type: "reaction", chatId, messageId, memberId, ...body });
    },
    /**
     * 替 Bot 发一条只有一段的消息：写进 `messages` 表，再发 `message` 事件。
     * @returns 存好的消息
     * @throws 数据库出错时抛出，这时不发事件
     */
    async say(note: BotNote): Promise<Message> {
      const message = presentMessage(await insertMessage(db, values(note)));
      events.publish({ type: "message", message });
      return message;
    },

    /**
     * 和 `say` 一样写一条替 Bot 发的消息，但写在调用方开的事务 `tx` 里，和调用方的别的改动一起提交或回滚，所以这里不发事件：
     * 事务提交之后，调用方用 `publish` 发出返回的消息；事务回滚了就不发。
     * @returns 写好的消息（事务还没提交）
     */
    async write(tx: Executor, note: BotNote): Promise<Message> {
      return presentMessage(await insertMessage(tx, values(note)));
    },

    /** 发 `message` 事件，告诉网页有这条消息。`write` 写的消息在事务提交之后用它发。 */
    publish(message: Message): void {
      events.publish({ type: "message", message });
    },

    /**
     * 存下成员或例行任务发的一条消息和它的附件（同一个事务），发 `message` 事件。不唤醒 Bot。
     * 例行任务的消息记着它所属的 Bot（`author_id`）和触发时的名称、触发方式。
     * @returns 存好的那一行（唤醒 Bot 时要用）和它在接口里的样子
     * @throws 附件在校验之后被别的消息用掉、或者刚好被清掉时，抛附件这一层的 `AppError`，整条消息不存；
     *   对话刚好被删时 `AppError("not-found", "没有这个对话")`；数据库的别的错误原样抛出
     */
    async store(input: StoreInput): Promise<{ row: MessageRow; message: Message }> {
      const { author } = input;
      const row = await db.transaction(async (tx) => {
        await input.consumeSchedule?.(tx);
        let reference: MessageReference | undefined;
        if (input.replyTo) {
          const quoted = await quoteSource(tx, input.replyTo, input.chatId);
          if (!quoted) throw new AppError("invalid", "只能引用当前对话里的消息");
          if (quoted.message.revision === "recalled")
            throw new AppError("invalid", "原消息已撤回，请取消引用");
          const attached = await attachments.of([input.replyTo], tx);
          reference = messageReference(
            live.message(quoted.message, quoted.run, attached.get(input.replyTo)),
          );
          if (!reference.text) throw new AppError("invalid", "这条消息没有可引用的内容");
        }
        const inserted = await insertMessage(tx, {
          channelId: input.chatId,
          authorKind: author.kind,
          clientMessageId: input.clientMessageId,
          deviceTargets: input.deviceTargets,
          source: input.external?.source,
          authorId: author.kind === "routine" ? author.botId : author.id,
          ...(author.kind === "routine" && {
            routineId: author.id,
            routineName: author.name,
            routineVia: author.via,
          }),
          fireId: input.fireId,
          reference,
          parts: [{ kind: "text", text: input.text }],
        });
        await recordMentions(
          tx,
          inserted.id,
          input.text,
          author.kind === "member" ? author.id : undefined,
        );
        await attachments.attach(tx, inserted.id, input.attachments);
        await input.stored?.(tx, inserted.id);
        await input.external?.stored(tx, inserted.id);
        return inserted;
      });
      const attached =
        input.attachments.length > 0 ? ((await attachments.of([row.id])).get(row.id) ?? []) : [];
      const message = presentMessage(row, { attachments: attached });
      events.publish({ type: "message", message });
      return { row, message };
    },

    /** 编辑或撤回不会重新派发任务，也不产生未读消息。 */
    async revise(id: string, memberId: string, body?: ReviseMessageBody | string) {
      const legacy = typeof body !== "object";
      const message = await db.transaction(async (tx) => {
        const row = await reviseMemberMessage(
          tx,
          id,
          memberId,
          legacy ? body : body.action === "edit" ? body.text : undefined,
          legacy,
        );
        const updated = presentMessage(row, {
          attachments: (await attachments.of([id], tx)).get(id),
        });
        const reference = messageReference(updated);
        if (legacy && row.recalled) reference.text = "已撤回";
        await refreshReferences(tx, row.channelId, reference);
        return updated;
      });
      events.publish({ type: legacy ? "message.updated" : "message.revised", message });
      return message;
    },

    /** 整批提交后才广播。转发只分享内容，不派发任务或沿用外部消息的回执。 */
    async forward(id: string, memberId: string, body: ForwardMessageBody): Promise<Message[]> {
      const attached = await attachments.of([id]);
      const sent = await db.transaction(async (tx) => {
        const [row] = await messagesByIds(tx, [id]);
        if (!row) throw new AppError("not-found", "原消息已不存在");
        const original = live.message(row.message, row.run, attached.get(id));
        const { parts, attachments: files } = forwardContent(original);
        if (
          original.run?.status === "running" ||
          original.run?.status === "lost" ||
          (!parts.length && !files.length)
        )
          throw new AppError("invalid", "这条消息暂时无法转发");
        const chats = await forwardChats(tx, [original.chatId, ...body.chatIds]);
        const sourceChat = chats.find((chat) => chat.id === original.chatId);
        if (!sourceChat || chats.length !== body.chatIds.length + 1)
          throw new AppError("invalid", "目标对话不存在、没有转发权限或是当前对话，请重新选择");
        const reference: MessageReference = {
          id,
          author: original.author,
          text: sourceChat.name,
          forward: { chatId: sourceChat.id, botId: sourceChat.botId, files, hasNote: !!body.note },
        };
        if (body.note) parts.unshift({ kind: "text", text: body.note });
        const result: Message[] = [];
        for (const channelId of body.chatIds) {
          result.push(
            presentMessage(
              await insertMessage(tx, {
                channelId,
                authorKind: "member",
                authorId: memberId,
                reference,
                parts,
              }),
            ),
          );
        }
        return result;
      });
      for (const message of sent) events.publish({ type: "message", message });
      return sent;
    },

    /** 只返回引用摘要，不把任务步骤带入置顶列表。 */
    async pins(chatId: string): Promise<MessageReference[]> {
      if (!(await chatExists(db, chatId))) throw new AppError("not-found", "没有这个对话");
      const rows = await pinnedMessages(db, chatId);
      const files = await attachments.of(rows.map((row) => row.id));
      return rows.map((row) =>
        messageReference(presentMessage(row, { attachments: files.get(row.id) })),
      );
    },

    /** 写入成功后通知在线成员刷新当前对话的置顶列表。 */
    async setPin(chatId: string, { messageId, pinned }: SetPinBody) {
      if (!(await setMessagePin(db, chatId, messageId, pinned)))
        throw new AppError("not-found", "对话里没有这条消息");
      events.publish({ type: "changed", resource: "pins", chatId });
    },

    /** 全部成员共享对话。命中结果每页 20 条，只给出正文片段。 */
    async search(query: SearchMessagesQuery): Promise<MessageSearchPage> {
      const limit = 20;
      const rows = await searchMessageRows(db, query, limit + 1);
      return {
        items: rows.slice(0, limit).map(presentSearchHit),
        hasMore: rows.length > limit,
      };
    },

    /**
     * 取一个对话里的一页消息，从早到晚排；同一时刻的几条按 id 排，每次取到的顺序相同。执行中的回复带着到当时为止的内容。
     * @param query `before` 只取排在这条消息之前的，不写取最新的一页；`limit` 最多几条，不写是 50
     * @throws 没有这个对话时 `AppError("not-found", "没有这个对话")`；`before` 不是这个对话里的消息时 `AppError("invalid", …)`
     */
    async page(chatId: string, query: MessagesQuery): Promise<MessagePage> {
      if (!(await chatExists(db, chatId))) throw new AppError("not-found", "没有这个对话");
      const { before } = query;
      if (before !== undefined && !(await messageInChat(db, before, chatId)))
        throw new AppError("invalid", "before 不是这个对话里的消息");
      const limit = query.limit ?? PAGE_DEFAULT;
      const rows = await latestMessages(db, chatId, before, limit + 1);
      const shown = rows.slice(0, limit).toReversed();
      const [reactions, attached, inputs] = await Promise.all([
        pageReactions(
          db,
          shown.map(({ message }) => message.id),
        ),
        attachments.of(
          shown
            .filter(({ message }) => message.authorKind === "member")
            .map(({ message }) => message.id),
        ),
        pageInputs(
          db,
          shown.flatMap(({ run }) => (run ? [run.id] : [])),
        ),
      ]);
      // 上面查库的这段时间里，任务可能刚好结束、落库并从内存里清掉：手里这一行还是执行中的样子，内存里又已经没有它了，
      // 直接用会把一条已经结束的回复报成执行中。这样的行重新读一次（库里已经是最终的内容）。
      const stale = shown
        .filter(({ run }) => run?.status === "running" && !live.get(run.id))
        .map(({ message }) => message.id);
      if (stale.length > 0) {
        const fresh = await messagesByIds(db, stale);
        const byId = new Map(fresh.map((row) => [row.message.id, row]));
        for (const [index, row] of shown.entries()) shown[index] = byId.get(row.message.id) ?? row;
      }
      return {
        messages: shown.map(({ message, run }) => {
          const result = live.message(message, run, attached.get(message.id));
          const list = reactions.get(message.id);
          if (list) result.reactions = list;
          if (result.run && !result.run.inputs) {
            const id = result.run.id;
            const records = inputs.flatMap((i) =>
              i.runId === id && i.state ? [{ messageId: i.messageId, state: i.state }] : [],
            );
            if (records.length) result.run = { ...result.run, inputs: records };
          }
          return result;
        }),
        hasMore: rows.length > limit,
      };
    },
  };
}
