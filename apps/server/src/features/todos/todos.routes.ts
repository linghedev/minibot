/** 登录后的成员共享团队待办，派发时以当前成员身份发消息。 */
import { createTodosSchema, editTodoSchema, executeTodoSchema } from "@minibot/protocol/api";
import { Hono } from "hono";
import { parseBody } from "#core/http/body.ts";
import { type ApiEnv, currentMember } from "#core/http/env.ts";
import type { createTodosService } from "./todos.service.ts";

/** 批量新建、单条编辑和执行均在写入后返回。 */
export function createTodosRoutes(service: ReturnType<typeof createTodosService>) {
  return new Hono<ApiEnv>()
    .get("/todos", async (c) => c.json(await service.list()))
    .post("/todos", async (c) => {
      await service.create((await parseBody(c, createTodosSchema)).items);
      return c.json({ ok: true });
    })
    .patch("/todos/:id", async (c) => {
      await service.edit(c.req.param("id"), await parseBody(c, editTodoSchema));
      return c.json({ ok: true });
    })
    .post("/todos/:id/execute", async (c) => {
      const { botId } = await parseBody(c, executeTodoSchema);
      await service.execute(c.req.param("id"), currentMember(c).id, botId);
      return c.json({ ok: true });
    });
}
