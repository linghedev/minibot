/** 看板只对外提供一种负责人，未分配或负责人被删除时返回空。 */
import type { KanbanTodo } from "@minibot/protocol/api";
import type { KanbanTodoRow } from "./kanbanTodos.repository.ts";

/** 省略仅用于排序的建立时间。 */
export function presentKanbanTodo(row: KanbanTodoRow): KanbanTodo {
  const {
    id,
    title,
    description,
    project,
    due,
    status,
    sourceId,
    resultBotId,
    messageId,
    botId,
    memberId,
  } = row;
  return {
    id,
    title,
    description,
    project,
    due,
    status,
    sourceId,
    resultBotId,
    messageId,
    owner: botId ? { kind: "bot", id: botId } : memberId ? { kind: "member", id: memberId } : null,
  };
}
