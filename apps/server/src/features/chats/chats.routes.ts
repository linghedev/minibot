/**
 * 对话的接口（PRD C-1），挂在 `/api` 下：`GET /chats` 列出每个 Bot 自己的对话和全部群聊，`POST /chats` 建一个群聊，
 * `PATCH /chats/:id` 编辑群聊设置，`PATCH /chats/:id/membership` 加入或退出群聊。
 * `GET /chats/:id/impact` 和 `DELETE /chats/:id` 是删除群聊前的确认和删除。
 * 请求体用 `@minibot/protocol/api` 里的 schema 校验；业务规则在 `chats.service.ts`。取消息、发消息的接口在 `messages.routes.ts`。
 */
import {
  type Chat,
  type ChatImpact,
  chatMembershipBodySchema,
  createChatBodySchema,
  type Ok,
  updateChatBodySchema,
} from "@minibot/protocol/api";
import { Hono } from "hono";
import { parseBody } from "#core/http/body.ts";
import { type ApiEnv, currentMember } from "#core/http/env.ts";
import type { ChatsService } from "./chats.service.ts";

/** 列出对话，创建、编辑和删除群聊。 */
export function createChatsRoutes(chats: ChatsService) {
  return new Hono<ApiEnv>()
    .get("/chats", async (c) => c.json((await chats.list(currentMember(c).id)) satisfies Chat[]))
    .post("/chats", async (c) => {
      const body = await parseBody(c, createChatBodySchema);
      return c.json((await chats.create(body, currentMember(c).id)) satisfies Chat);
    })
    .patch("/chats/:id", async (c) => {
      const body = await parseBody(c, updateChatBodySchema);
      return c.json(
        (await chats.update(c.req.param("id"), body, currentMember(c).id)) satisfies Chat,
      );
    })
    .patch("/chats/:id/membership", async (c) => {
      const { joined } = await parseBody(c, chatMembershipBodySchema);
      return c.json(
        (await chats.membership(c.req.param("id"), currentMember(c).id, joined)) satisfies Chat,
      );
    })
    .get("/chats/:id/impact", async (c) =>
      c.json((await chats.impact(c.req.param("id"))) satisfies ChatImpact),
    )
    .delete("/chats/:id", async (c) => {
      await chats.remove(c.req.param("id"));
      return c.json({ ok: true } satisfies Ok);
    });
}
