/** 按联查顺序组装团队待办，空待办也保留。 */
import type { TeamTodo } from "@minibot/protocol/api";
import type { listTodos } from "./todos.repository.ts";

/** 每个待办只返回一次。 */
export function presentTodos(rows: Awaited<ReturnType<typeof listTodos>>): TeamTodo[] {
  const result = new Map<string, TeamTodo>();
  for (const { id, title, task } of rows) {
    let todo = result.get(id);
    if (!todo) {
      todo = { id, title, subtasks: [] };
      result.set(id, todo);
    }
    if (task) todo.subtasks.push(task);
  }
  return [...result.values()];
}
