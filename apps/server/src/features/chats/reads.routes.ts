/**
 * 查询首条未读和数量，标记已读（D3）。挂在 `/api` 下：`POST /chats/:id/read`，成功后给这个成员的全部连接发 `read` 事件。
 * 请求体用 `@minibot/protocol/api` 里的 schema 校验；规则在 `reads.service.ts`。对话列表里每条对话的未读状态由 `GET /chats` 带出。
 */
import { receiptBodySchema, markReadBodySchema, type ReadState } from "@minibot/protocol/api";
import { Hono } from "hono";
import { parseBody } from "#core/http/body.ts";
import { type ApiEnv, currentMember } from "#core/http/env.ts";
import type { ReadsService } from "./reads.service.ts";

/** 按登录成员查询未读、标记已读。 */
export function createReadsRoutes(reads: ReadsService) {
  return new Hono<ApiEnv>()
    .get("/chats/:id/unread", async (c) =>
      c.json(await reads.summary(currentMember(c).id, c.req.param("id"))),
    )
    .get("/chats/:id/receipts", async (c) =>
      c.json(await reads.receipts(currentMember(c).id, c.req.param("id"))),
    )
    .post("/chats/:id/receipts", async (c) => {
      const body = await parseBody(c, receiptBodySchema);
      await reads.seen(currentMember(c).id, c.req.param("id"), body.messageIds);
      return c.json({ ok: true });
    })
    .post("/chats/:id/read", async (c) => {
      const memberId = currentMember(c).id;
      const body = await parseBody(c, markReadBodySchema);
      return c.json(
        (await reads.mark(memberId, c.req.param("id"), body.messageId)) satisfies ReadState,
      );
    });
}
