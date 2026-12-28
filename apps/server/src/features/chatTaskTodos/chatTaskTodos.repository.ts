/** 待办与消息、执行任务的关联查询。来源可删除，回写只匹配仍在等待的那一次执行。 */
import { and, desc, eq, ne } from "drizzle-orm";
import type { ChatTaskTodoDraft, ChatTaskTodoEdit } from "@minibot/protocol/api";
import { type Executor, pgErrorCode } from "#core/db/client.ts";
import { channels, messages, runs, chatTaskTodos } from "#core/db/schema/index.ts";
import { AppError } from "#core/errors.ts";

function rejected(error: unknown): never {
  if (pgErrorCode(error) === "23503") throw new AppError("not-found", "原消息或负责人已不存在");
  throw error;
}
/** 一条语句写入整批，任何来源失效都不保存。 */
export async function insertChatTaskTodos(db: Executor, items: ChatTaskTodoDraft[]) {
  await db.insert(chatTaskTodos).values(items).catch(rejected);
}
/** 用原消息所在对话区分群聊与 Bot 对话。 */
export async function listChatTaskTodos(db: Executor) {
  return db
    .select({ row: chatTaskTodos, chatId: channels.id, sourceBotId: channels.botId })
    .from(chatTaskTodos)
    .leftJoin(messages, eq(messages.id, chatTaskTodos.messageId))
    .leftJoin(channels, eq(channels.id, messages.channelId))
    .orderBy(desc(chatTaskTodos.createdAt), chatTaskTodos.id);
}
/** 修改和派发共用行锁，避免同一条待办重复下发。 */
export async function lockChatTaskTodo(db: Executor, id: string) {
  return (await db.select().from(chatTaskTodos).where(eq(chatTaskTodos.id, id)).for("update"))[0];
}
/** 每个 Bot 只在自己的对话中执行待办。 */
export async function botChat(db: Executor, botId: string) {
  return (await db.select({ id: channels.id }).from(channels).where(eq(channels.botId, botId)))[0];
}
/** 只在持有待办行锁时调用。 */
export async function changeChatTaskTodo(
  db: Executor,
  id: string,
  changes:
    | ChatTaskTodoEdit
    | { botId: string; runId: string; replyId: string; status: "doing"; result: null },
) {
  await db.update(chatTaskTodos).set(changes).where(eq(chatTaskTodos.id, id)).catch(rejected);
}
/** 重启后可一次查出所有错过结束通知的执行。 */
export async function finished(db: Executor, id?: string) {
  return db
    .select({ id: runs.id, status: runs.status, error: runs.error, parts: messages.parts })
    .from(chatTaskTodos)
    .innerJoin(runs, eq(chatTaskTodos.runId, runs.id))
    .leftJoin(messages, eq(chatTaskTodos.replyId, messages.id))
    .where(and(ne(runs.status, "running"), id ? eq(runs.id, id) : undefined));
}
/** 清除执行编号后，重复通知不会覆盖成员后续的修改。 */
export async function complete(db: Executor, id: string, result: string, success: boolean) {
  await db
    .update(chatTaskTodos)
    .set({ runId: null, result, status: success ? "done" : "pending" })
    .where(eq(chatTaskTodos.runId, id));
}
