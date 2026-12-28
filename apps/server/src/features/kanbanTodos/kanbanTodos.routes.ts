/** 登录成员共用看板。派发时只信任会话中的发送人。 */
import {
  kanbanTodoBodySchema,
  kanbanTodoMoveSchema,
  kanbanTodoDispatchSchema,
} from "@minibot/protocol/api";
import { Hono } from "hono";
import { type ApiEnv, currentMember } from "#core/http/env.ts";
import { parseBody } from "#core/http/body.ts";
import type { createKanbanTodosService } from "./kanbanTodos.service.ts";

/** 完整编辑和仅移动卡片分别校验。 */
export function createKanbanTodosRoutes(service: ReturnType<typeof createKanbanTodosService>) {
  return new Hono<ApiEnv>()
    .get("/kanban-todos", async (c) => c.json(await service.list()))
    .post("/kanban-todos", async (c) =>
      c.json(await service.save(await parseBody(c, kanbanTodoBodySchema))),
    )
    .put("/kanban-todos/:id", async (c) =>
      c.json(await service.save(await parseBody(c, kanbanTodoBodySchema), c.req.param("id"))),
    )
    .patch("/kanban-todos/:id", async (c) =>
      c.json(
        await service.move(c.req.param("id"), (await parseBody(c, kanbanTodoMoveSchema)).status),
      ),
    )
    .post("/kanban-todos/:id/dispatch", async (c) =>
      c.json(
        await service.handoff(
          c.req.param("id"),
          (await parseBody(c, kanbanTodoDispatchSchema)).botId,
          currentMember(c).id,
        ),
      ),
    );
}
