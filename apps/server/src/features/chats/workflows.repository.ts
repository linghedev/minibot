/** 看板读取任务和公开回复。实例只保存步骤和任务的对应关系，避免复制执行状态。 */
import { desc, eq, inArray, or } from "drizzle-orm";
import type { Executor } from "#core/db/client.ts";
import { channels, messages, runs, workflows, workflowRuns } from "#core/db/schema/index.ts";
import type { Workflow } from "@minibot/protocol/api";

/** 群聊删除时实例一起删除。 */
export type Instance = typeof workflowRuns.$inferSelect;

/** 定义按保存时间倒序列出。 */
export function definitions(db: Executor) {
  return db.select().from(workflows).orderBy(desc(workflows.createdAt));
}
/** 保存独立于实例的团队定义。 */
export async function saveDefinition(db: Executor, definition: Workflow) {
  const [row] = await db.insert(workflows).values({ definition }).returning();
  return { ...definition, id: row!.id };
}
/** 启动后不再读取原定义。 */
export async function insertInstance(db: Executor, data: typeof workflowRuns.$inferInsert) {
  await db.insert(workflowRuns).values(data);
}
/** 派发完一项立即保存，后续完成通知据此去重。 */
export async function recordAttempts(db: Executor, row: Instance) {
  await db
    .update(workflowRuns)
    .set({ attempts: row.attempts })
    .where(eq(workflowRuns.chatId, row.chatId));
}
/** 指定群聊时只读取对应实例。 */
export function instances(db: Executor, chatId?: string) {
  return db
    .select()
    .from(workflowRuns)
    .where(chatId ? eq(workflowRuns.chatId, chatId) : undefined)
    .orderBy(desc(workflowRuns.createdAt));
}
/** 取最近的普通任务、所有在执行的任务，以及流水线关联的任务。 */
export function boardRows(db: Executor, flows: Instance[], chatId?: string) {
  const recent = db.select({ id: runs.id }).from(runs).orderBy(desc(runs.startedAt)).limit(200);
  const ids = flows.flatMap((f) => f.attempts.flatMap((a) => (a.runId ? [a.runId] : [])));
  return db
    .select({
      id: runs.id,
      botId: runs.botId,
      chatId: runs.channelId,
      origin: runs.origin,
      status: runs.status,
      error: runs.error,
      startedAt: runs.startedAt,
      chatName: channels.name,
      messageId: messages.id,
      reference: messages.reference,
      parts: messages.parts,
    })
    .from(runs)
    .innerJoin(channels, eq(channels.id, runs.channelId))
    .leftJoin(messages, eq(messages.runId, runs.id))
    .where(
      chatId
        ? eq(runs.channelId, chatId)
        : or(inArray(runs.id, recent), eq(runs.status, "running"), inArray(runs.id, ids)),
    )
    .orderBy(desc(runs.startedAt));
}
