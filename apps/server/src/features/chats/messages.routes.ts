/**
 * 消息和任务的接口（PRD C-1 ～ C-5），挂在 `/api` 下：`GET /chats/search` 搜索正文，`GET /chats/:id/messages` 分页取消息，`POST /chats/:id/messages` 发一条消息，
 * `POST /runs/:id/stop` 停止一次任务。查询参数和请求体用 `@minibot/protocol/api` 里的 schema 校验；
 * 取消息在 `messages.service.ts`，发消息、唤醒 Bot、停止任务在 `runs.service.ts`。
 *
 * - 发消息的响应在被唤醒的 Bot 的任务下发之后才返回，但不等任务做完；Bot 的回复从 `/ws` 来。
 * - 停止任务任何成员都可以；任务已经结束也返回成功，只有这个任务不存在（或已经随 Bot 删掉）才是 404。
 */
import {
  type Message,
  type MessagePage,
  messagesQuerySchema,
  retryMessageBodySchema,
  searchMessagesQuerySchema,
  type Ok,
  scheduleTimeSchema,
  scheduleMessageSchema,
  sendMessageBodySchema,
} from "@minibot/protocol/api";
import { Hono } from "hono";
import { AppError } from "#core/errors.ts";
import { parseBody, parseQuery } from "#core/http/body.ts";
import { type ApiEnv, currentMember } from "#core/http/env.ts";
import type { MessagesService } from "./messages.service.ts";
import type { createScheduledService } from "./scheduled.service.ts";
import type { RunsService } from "./runs.service.ts";

/** 消息搜索、分页、发送、重试和停止任务。 */
export function createMessagesRoutes(
  messages: MessagesService,
  runs: RunsService,
  scheduled: ReturnType<typeof createScheduledService>,
) {
  return new Hono<ApiEnv>()
    .get("/scheduled-messages", async (c) => c.json(await scheduled.list(currentMember(c).id)))
    .post("/chats/:id/scheduled-messages", async (c) => {
      const { sendAt, body } = await parseBody(c, scheduleMessageSchema);
      await scheduled.create(currentMember(c).id, c.req.param("id"), body, sendAt);
      return c.json({ ok: true } satisfies Ok);
    })
    .patch("/scheduled-messages/:id", async (c) => {
      const { sendAt } = await parseBody(c, scheduleTimeSchema);
      await scheduled.change(currentMember(c).id, c.req.param("id"), sendAt);
      return c.json({ ok: true } satisfies Ok);
    })
    .delete("/scheduled-messages/:id", async (c) => {
      await scheduled.change(currentMember(c).id, c.req.param("id"));
      return c.json({ ok: true } satisfies Ok);
    })
    .get("/chats/search", async (c) =>
      c.json(await messages.search(parseQuery(c, searchMessagesQuerySchema))),
    )
    .get("/chats/:id/messages", async (c) => {
      const query = parseQuery(c, messagesQuerySchema);
      return c.json((await messages.page(c.req.param("id"), query)) satisfies MessagePage);
    })
    .post("/chats/:id/messages", async (c) => {
      const body = await parseBody(c, sendMessageBodySchema);
      const memberId = currentMember(c).id;
      return c.json((await runs.send(c.req.param("id"), memberId, body)) satisfies Message);
    })
    .post("/messages/:id/retry", async (c) => {
      const body = await parseBody(c, retryMessageBodySchema);
      await runs.retry(c.req.param("id"), currentMember(c).id, body);
      return c.json({ ok: true } satisfies Ok);
    })
    .post("/runs/:id/stop", async (c) => {
      if (!(await runs.stop(c.req.param("id")))) throw new AppError("not-found", "没有这个任务");
      return c.json({ ok: true } satisfies Ok);
    });
}
