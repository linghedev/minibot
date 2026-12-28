/** 看板复用成员发消息的派发流程。只有任务启动后才改负责人和状态，结果由对话持续更新。 */
import { randomUUID } from "node:crypto";
import type { KanbanTodoBody } from "@minibot/protocol/api";
import type { Db } from "#core/db/client.ts";
import { AppError } from "#core/errors.ts";
import type { Events } from "#core/ws/events.ts";
import type { RunsService } from "#features/chats/runs.service.ts";
import type { ReadsService } from "#features/chats/reads.service.ts";
import { presentKanbanTodo } from "./kanbanTodos.presenter.ts";
import {
  botChat,
  findKanbanTodo,
  insertKanbanTodo,
  listKanbanTodos,
  updateKanbanTodo,
  type KanbanTodoRow,
} from "./kanbanTodos.repository.ts";

function fields({ owner, ...body }: KanbanTodoBody) {
  return {
    ...body,
    memberId: owner?.kind === "member" ? owner.id : null,
    botId: owner?.kind === "bot" ? owner.id : null,
  };
}

/** 每次写入成功后通知所有打开看板的成员。 */
export function createKanbanTodosService({
  db,
  events,
  dispatch,
  markSent,
}: {
  db: Db;
  events: Events;
  dispatch: RunsService["dispatch"];
  markSent: ReadsService["markSent"];
}) {
  function changed(row: KanbanTodoRow | undefined) {
    if (!row) throw new AppError("not-found", "没有这条待办");
    events.publish({ type: "changed", resource: "kanbanTodos" });
    return presentKanbanTodo(row);
  }
  return {
    async list() {
      return (await listKanbanTodos(db)).map(presentKanbanTodo);
    },
    async save(body: KanbanTodoBody, id?: string) {
      return changed(
        id
          ? await updateKanbanTodo(db, id, fields(body))
          : await insertKanbanTodo(db, fields(body)),
      );
    },
    async move(id: string, status: KanbanTodoBody["status"]) {
      return changed(await updateKanbanTodo(db, id, { status }));
    },
    async handoff(id: string, botId: string, memberId: string) {
      const todo = await findKanbanTodo(db, id);
      if (!todo) throw new AppError("not-found", "没有这条待办");
      const chat = await botChat(db, botId);
      if (!chat) throw new AppError("not-found", "没有这个 Bot");
      const text = [
        "请处理这条待办，并在这里回复结果。",
        todo.title,
        todo.project && "项目：" + todo.project,
        todo.due && "截止日期：" + todo.due,
        todo.description,
      ]
        .filter(Boolean)
        .join("\n");
      // 独立会话避免把卡片当作对话中其他任务的插话。
      const sent = await dispatch({
        chatId: chat.id,
        author: { kind: "member", id: memberId },
        text,
        steer: false,
        sessionId: randomUUID(),
      });
      if (!sent) throw new AppError("not-found", "没有这个对话");
      await markSent(memberId, sent.message);
      const reply = sent.woken[0];
      if (reply?.outcome !== "started")
        throw new AppError("conflict", "Bot 未能开始处理，请到它的对话查看原因");
      return changed(
        await updateKanbanTodo(db, id, {
          memberId: null,
          botId,
          status: "doing",
          resultBotId: botId,
          messageId: reply.messageId ?? sent.message.id,
        }),
      );
    },
  };
}
