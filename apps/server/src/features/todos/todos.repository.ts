/** 看板按新建时间倒序。关联对象在保存前被删除时，由外键识别失效的选择。 */
import { desc, eq } from "drizzle-orm";
import { type Executor, pgErrorCode } from "#core/db/client.ts";
import { channels, todos } from "#core/db/schema/index.ts";
import { AppError } from "#core/errors.ts";

/** 查询和写入返回相同的列。 */
export type TodoRow = typeof todos.$inferSelect;

function rejected(error: unknown): never {
  if (pgErrorCode(error) === "23503")
    throw new AppError("invalid", "负责人或关联对话已不存在，请重新选择");
  throw error;
}

/** 返回团队的全部待办，供网页组合筛选。 */
export async function listTodos(db: Executor) {
  return db.select().from(todos).orderBy(desc(todos.createdAt), todos.id);
}

/** 只取指定的待办，找不到时返回空。 */
export async function findTodo(db: Executor, id: string) {
  return (await db.select().from(todos).where(eq(todos.id, id)))[0];
}

/** 派发始终使用目标 Bot 自己的对话。 */
export async function botChat(db: Executor, botId: string) {
  return (await db.select({ id: channels.id }).from(channels).where(eq(channels.botId, botId)))[0];
}

/** 新待办的编号和建立时间由数据库层补齐。 */
export async function insertTodo(db: Executor, values: typeof todos.$inferInsert) {
  return (await db.insert(todos).values(values).returning().catch(rejected))[0]!;
}

/** 移动时只写状态，保留同时发生的内容修改。 */
export async function updateTodo(db: Executor, id: string, changes: Partial<TodoRow>) {
  return (
    await db.update(todos).set(changes).where(eq(todos.id, id)).returning().catch(rejected)
  )[0];
}
