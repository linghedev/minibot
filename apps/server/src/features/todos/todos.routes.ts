/** 登录成员共用看板。派发时只信任会话中的发送人。 */
import { todoBodySchema, todoMoveSchema, todoDispatchSchema } from "@minibot/protocol/api";
import { Hono } from "hono";
import { type ApiEnv, currentMember } from "#core/http/env.ts";
import { parseBody } from "#core/http/body.ts";
import type { createTodosService } from "./todos.service.ts";

/** 完整编辑和仅移动卡片分别校验。 */
export function createTodosRoutes(service: ReturnType<typeof createTodosService>) {
  return new Hono<ApiEnv>()
    .get("/todos", async (c) => c.json(await service.list()))
    .post("/todos", async (c) => c.json(await service.save(await parseBody(c, todoBodySchema))))
    .put("/todos/:id", async (c) =>
      c.json(await service.save(await parseBody(c, todoBodySchema), c.req.param("id"))),
    )
    .patch("/todos/:id", async (c) =>
      c.json(await service.move(c.req.param("id"), (await parseBody(c, todoMoveSchema)).status)),
    )
    .post("/todos/:id/dispatch", async (c) =>
      c.json(
        await service.handoff(
          c.req.param("id"),
          (await parseBody(c, todoDispatchSchema)).botId,
          currentMember(c).id,
        ),
      ),
    );
}
