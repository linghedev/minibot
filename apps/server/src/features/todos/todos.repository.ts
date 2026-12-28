/** 待办与子任务一次联查，同一次读取里的进度和清单来自同一份数据。 */
import { desc, eq } from "drizzle-orm";
import type { SubtaskBody, SubtaskPatch } from "@minibot/protocol/api";
import { type Executor, pgConstraint } from "#core/db/client.ts";
import { kanbanTodos as todos } from "#core/db/schema/kanbanTodos.ts";
import { subtasks } from "#core/db/schema/todos.ts";
import { AppError } from "#core/errors.ts";

/** 新待办排前面，待办内按添加顺序排。 */
export function listTodos(db: Executor) {
  return db
    .select({
      id: todos.id,
      title: todos.title,
      task: {
        id: subtasks.id,
        title: subtasks.title,
        done: subtasks.done,
        assigneeId: subtasks.assigneeId,
      },
    })
    .from(todos)
    .leftJoin(subtasks, eq(todos.id, subtasks.todoId))
    .orderBy(desc(todos.createdAt), todos.id, subtasks.createdAt, subtasks.id);
}
/** 返回新待办的标识，供网页展开。 */
export async function insertTodo(db: Executor, title: string) {
  const [row] = await db
    .insert(todos)
    .values({ title, description: "", project: "", status: "open" })
    .returning({ id: todos.id });
  return row!;
}
function rejected(error: unknown): never {
  switch (pgConstraint(error)) {
    case "todo_subtasks_todo_id_todos_id_fk":
      throw new AppError("not-found", "没有这条待办");
    case "todo_subtasks_assignee_id_users_id_fk":
      throw new AppError("not-found", "没有这个成员");
    default:
      throw error;
  }
}
/** 父项或成员不存在时抛出对应的业务错误。 */
export async function insertSubtask(db: Executor, todoId: string, body: SubtaskBody) {
  const [row] = await db
    .insert(subtasks)
    .values({ ...body, todoId })
    .returning({ id: subtasks.id })
    .catch(rejected);
  return row!;
}
/** 子任务已经删除时返回 false。 */
export async function updateSubtask(db: Executor, id: string, patch: SubtaskPatch) {
  return (
    (
      await db
        .update(subtasks)
        .set(patch)
        .where(eq(subtasks.id, id))
        .returning({ id: subtasks.id })
        .catch(rejected)
    ).length > 0
  );
}
/** 子任务已经删除时返回 false。 */
export async function deleteSubtask(db: Executor, id: string) {
  return (
    (await db.delete(subtasks).where(eq(subtasks.id, id)).returning({ id: subtasks.id })).length > 0
  );
}
