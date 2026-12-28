/** 登录后的成员共享团队待办，派发时以当前成员身份发消息。 */
import {
  createChatTaskTodosSchema,
  editChatTaskTodoSchema,
  executeChatTaskTodoSchema,
} from "@minibot/protocol/api";
import { Hono } from "hono";
import { parseBody } from "#core/http/body.ts";
import { type ApiEnv, currentMember } from "#core/http/env.ts";
import type { createChatTaskTodosService } from "./chatTaskTodos.service.ts";

/** 批量新建、单条编辑和执行均在写入后返回。 */
export function createChatTaskTodosRoutes(service: ReturnType<typeof createChatTaskTodosService>) {
  return new Hono<ApiEnv>()
    .get("/chat-todos", async (c) => c.json(await service.list()))
    .post("/chat-todos", async (c) => {
      await service.create((await parseBody(c, createChatTaskTodosSchema)).items);
      return c.json({ ok: true });
    })
    .patch("/chat-todos/:id", async (c) => {
      await service.edit(c.req.param("id"), await parseBody(c, editChatTaskTodoSchema));
      return c.json({ ok: true });
    })
    .post("/chat-todos/:id/execute", async (c) => {
      const { botId } = await parseBody(c, executeChatTaskTodoSchema);
      await service.execute(c.req.param("id"), currentMember(c).id, botId);
      return c.json({ ok: true });
    });
}
