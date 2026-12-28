/** 登录后的团队待办接口，子任务有独立的全局标识。 */
import { Hono } from "hono";
import { todoBodySchema, subtaskBodySchema, subtaskPatchSchema } from "@minibot/protocol/api";
import type { ApiEnv } from "#core/http/env.ts";
import { parseBody } from "#core/http/body.ts";
import type { createTodosService } from "./todos.service.ts";

/** 挂载在 /api 下，所有成员均可分配和更新子任务。 */
export function createTodosRoutes(todos: ReturnType<typeof createTodosService>) {
  return new Hono<ApiEnv>()
    .get("/todos", async (c) => c.json(await todos.list()))
    .post("/todos", async (c) =>
      c.json(await todos.create((await parseBody(c, todoBodySchema)).title)),
    )
    .post("/todos/:id/subtasks", async (c) =>
      c.json(await todos.add(c.req.param("id"), await parseBody(c, subtaskBodySchema))),
    )
    .patch("/subtasks/:id", async (c) => {
      await todos.edit(c.req.param("id"), await parseBody(c, subtaskPatchSchema));
      return c.json({ ok: true });
    })
    .delete("/subtasks/:id", async (c) => {
      await todos.remove(c.req.param("id"));
      return c.json({ ok: true });
    });
}
