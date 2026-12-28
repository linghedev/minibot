/** 已登录成员的群聊投票接口。成员身份只取自当前会话。 */
import { createPollSchema, pollActionSchema } from "@minibot/protocol/api";
import { Hono } from "hono";
import { parseBody } from "#core/http/body.ts";
import { type ApiEnv, currentMember } from "#core/http/env.ts";
import type { createPollsService } from "./polls.service.ts";

/** 路径中的群聊编号同时约束查询和修改。 */
export function createPollsRoutes(service: ReturnType<typeof createPollsService>) {
  return new Hono<ApiEnv>()
    .get("/chats/:id/polls", async (c) =>
      c.json(await service.list(c.req.param("id"), currentMember(c))),
    )
    .post("/chats/:id/polls", async (c) =>
      c.json(
        await service.create(
          c.req.param("id"),
          currentMember(c),
          await parseBody(c, createPollSchema),
        ),
      ),
    )
    .post("/chats/:id/polls/action", async (c) =>
      c.json(
        await service.act(
          c.req.param("id"),
          currentMember(c),
          await parseBody(c, pollActionSchema),
        ),
      ),
    );
}
