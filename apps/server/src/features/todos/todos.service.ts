/** 团队共用一份清单，每次单条写入成功后通知所有在线成员。 */
import type { SubtaskBody, SubtaskPatch } from "@minibot/protocol/api";
import type { Db } from "#core/db/client.ts";
import type { Events } from "#core/ws/events.ts";
import { AppError } from "#core/errors.ts";
import {
  insertTodo,
  insertSubtask,
  listTodos,
  updateSubtask,
  deleteSubtask,
} from "./todos.repository.ts";
import { presentTodos } from "./todos.presenter.ts";

/** 已删除的子任务无法继续编辑或删除，失败不广播。 */
export function createTodosService({ db, events }: { db: Db; events: Events }) {
  function changed() {
    events.publish({ type: "changed", resource: "todos" });
  }
  return {
    async list() {
      return presentTodos(await listTodos(db));
    },
    async create(title: string) {
      const row = await insertTodo(db, title);
      changed();
      return row;
    },
    async add(todoId: string, body: SubtaskBody) {
      const row = await insertSubtask(db, todoId, body);
      changed();
      return row;
    },
    async edit(id: string, patch: SubtaskPatch) {
      if (!(await updateSubtask(db, id, patch))) throw new AppError("not-found", "没有这条子任务");
      changed();
    },
    async remove(id: string) {
      if (!(await deleteSubtask(db, id))) throw new AppError("not-found", "没有这条子任务");
      changed();
    },
  };
}
