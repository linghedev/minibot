/**
 * 消息和任务的接口（PRD C-1 ～ C-5），挂在 `/api` 下：`GET /chats/search` 搜索正文，`GET /chats/:id/messages` 分页取消息，`POST /chats/:id/messages` 发一条消息，
 * `POST /runs/:id/stop` 停止一次任务。查询参数和请求体用 `@minibot/protocol/api` 里的 schema 校验；
 * 取消息在 `messages.service.ts`，发消息、唤醒 Bot、停止任务在 `runs.service.ts`。
 *
 * - 发消息的响应在被唤醒的 Bot 的任务下发之后才返回，但不等任务做完；Bot 的回复从 `/ws` 来。
 * - 停止任务任何成员都可以；任务已经结束也返回成功，只有这个任务不存在（或已经随 Bot 删掉）才是 404。
 */
import {
  comparisonBodySchema,
  inboxUpdateSchema,
  type Message,
  openBranchSchema,
  resolveBranchSchema,
  markReadBodySchema,
  type MessagePage,
  editMessageBodySchema,
  forwardMessageBodySchema,
  reactionBodySchema,
  messagesQuerySchema,
  reviseMessageBodySchema,
  setPinBodySchema,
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
    .get("/chats/:id/comparison", (c) =>
      c.json(runs.comparisons.get(c.req.param("id"), currentMember(c).id)),
    )
    .post("/chats/:id/comparison", async (c) =>
      c.json(
        await runs.comparisons.change(
          c.req.param("id"),
          currentMember(c).id,
          await parseBody(c, comparisonBodySchema),
        ),
      ),
    )
    .get("/inbox", async (c) => c.json(await messages.inbox(currentMember(c).id)))
    .post("/inbox/:id", async (c) => {
      await messages.markInbox(
        currentMember(c).id,
        c.req.param("id"),
        await parseBody(c, inboxUpdateSchema),
      );
      return c.json({ ok: true } satisfies Ok);
    })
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
    .get("/chats/:id/branches", async (c) => c.json(await messages.branches(c.req.param("id"))))
    .post("/chats/:id/branches", async (c) =>
      c.json(
        await messages.openBranch(
          c.req.param("id"),
          await parseBody(c, openBranchSchema),
          currentMember(c).id,
        ),
      ),
    )
    .patch("/branches/:id", async (c) => {
      await messages.resolve(c.req.param("id"), (await parseBody(c, resolveBranchSchema)).resolved);
      return c.json({ ok: true } satisfies Ok);
    })
    .post("/branches/:id/conclusion", async (c) =>
      c.json(
        await messages.conclude(
          c.req.param("id"),
          (await parseBody(c, markReadBodySchema)).messageId,
          currentMember(c).id,
        ),
      ),
    )
    .get("/chats/search", async (c) =>
      c.json(await messages.search(parseQuery(c, searchMessagesQuerySchema))),
    )
    .get("/chats/:id/pins", async (c) => c.json(await messages.pins(c.req.param("id"))))
    .post("/chats/:id/pins", async (c) => {
      await messages.setPin(c.req.param("id"), await parseBody(c, setPinBodySchema));
      return c.json({ ok: true } satisfies Ok);
    })
    .get("/chats/:id/messages", async (c) => {
      const query = parseQuery(c, messagesQuerySchema);
      return c.json((await messages.page(c.req.param("id"), query)) satisfies MessagePage);
    })
    .post("/chats/:id/messages", async (c) => {
      const body = await parseBody(c, sendMessageBodySchema);
      const memberId = currentMember(c).id;
      return c.json((await runs.send(c.req.param("id"), memberId, body)) satisfies Message);
    })
    .patch("/messages/:id", async (c) => {
      const body = await parseBody(c, reviseMessageBodySchema.or(editMessageBodySchema));
      return c.json(
        await runs.revise(
          c.req.param("id"),
          currentMember(c).id,
          "action" in body ? body : body.text,
        ),
      );
    })
    .delete("/messages/:id", async (c) =>
      c.json(await runs.revise(c.req.param("id"), currentMember(c).id)),
    )
    .post("/messages/:id/forward", async (c) => {
      const body = await parseBody(c, forwardMessageBodySchema);
      return c.json(await messages.forward(c.req.param("id"), currentMember(c).id, body));
    })
    .post("/messages/:id/reaction", async (c) => {
      const body = await parseBody(c, reactionBodySchema);
      await messages.react(c.req.param("id"), currentMember(c).id, body);
      return c.json({ ok: true } satisfies Ok);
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
