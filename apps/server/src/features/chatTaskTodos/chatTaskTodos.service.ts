/** 团队待办通过对话派发器启动独立会话，按任务编号回写最终回复。 */
import { randomUUID } from "node:crypto";
import {
  messageText,
  type ChatTaskTodo,
  type ChatTaskTodoDraft,
  type ChatTaskTodoEdit,
} from "@minibot/protocol/api";
import type { Db, Executor } from "#core/db/client.ts";
import { AppError } from "#core/errors.ts";
import type { RunsService } from "#features/chats/runs.service.ts";
import * as repo from "./chatTaskTodos.repository.ts";

async function editable(tx: Executor, id: string) {
  const row = await repo.lockChatTaskTodo(tx, id);
  if (!row) throw new AppError("not-found", "没有这条待办");
  if (row.runId) throw new AppError("conflict", "Bot 正在执行这条待办");
  return row;
}
/** 派发可能在关联编号提交前就结束，读取时也补写遗漏的结果。 */
export function createChatTaskTodosService(db: Db, runs: RunsService) {
  const active = new Set<string>();
  async function collect(runId?: string) {
    for (const run of await repo.finished(db, runId)) {
      active.delete(run.id);
      const text = messageText({ parts: run.parts ?? [] });
      const success = run.status === "succeeded";
      await repo.complete(
        db,
        run.id,
        success ? text || "执行完成" : [run.error || "执行未完成", text].filter(Boolean).join("\n"),
        success,
      );
    }
  }
  runs.onEnded(({ id }) => {
    if (active.delete(id))
      void collect(id).catch((error: unknown) => console.error("待办结果保存失败", error));
  });
  return {
    async list(): Promise<ChatTaskTodo[]> {
      await collect();
      return (await repo.listChatTaskTodos(db)).map(({ row, chatId, sourceBotId }) => {
        const { createdAt: _, runId, ...item } = row;
        return { ...item, chatId, sourceBotId, running: !!runId };
      });
    },
    create: (items: ChatTaskTodoDraft[]) => repo.insertChatTaskTodos(db, items),
    edit: (id: string, body: ChatTaskTodoEdit) =>
      db.transaction(async (tx) => {
        await editable(tx, id);
        await repo.changeChatTaskTodo(tx, id, body);
      }),
    async execute(id: string, memberId: string, botId: string) {
      const runId = await db.transaction(async (tx) => {
        const todo = await editable(tx, id);
        if (todo.status === "done") throw new AppError("conflict", "已完成的待办不能派发");
        const chat = await repo.botChat(tx, botId);
        if (!chat) throw new AppError("not-found", "没有这个 Bot");
        const sent = await runs.dispatch({
          chatId: chat.id,
          author: { kind: "member", id: memberId },
          text: "请执行团队待办：" + todo.title + (todo.due ? "\n截止日期：" + todo.due : ""),
          sessionId: randomUUID(),
          steer: false,
        });
        const reply = sent?.woken[0];
        if (!reply?.runId || !reply.messageId)
          throw new AppError(
            "conflict",
            reply?.outcome === "no-model"
              ? "请先为 Bot 设置模型"
              : "Bot 未能开始执行，请检查工作环境或查看对话",
          );
        await repo.changeChatTaskTodo(tx, id, {
          botId,
          runId: reply.runId,
          replyId: reply.messageId,
          status: "doing",
          result: null,
        });
        return reply.runId;
      });
      // 只监听由待办启动的执行。注册前已经返回的回复由这一次查询补上。
      active.add(runId);
      await collect(runId);
    },
  };
}
