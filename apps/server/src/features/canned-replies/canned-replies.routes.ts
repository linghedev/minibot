/** 常用回复仅供登录成员管理，选用回复无需调用发送接口。 */
import { cannedReplyBodySchema } from "@minibot/protocol/api";
import { Hono } from "hono";
import { parseBody } from "#core/http/body.ts";
import type { ApiEnv } from "#core/http/env.ts";
import type { createCannedReplyService } from "./canned-replies.service.ts";

/** 挂在团队的网页接口下。 */
export function createCannedReplyRoutes(replies: ReturnType<typeof createCannedReplyService>) {
  return new Hono<ApiEnv>()
    .get("/canned-replies", async (c) => c.json(await replies.list()))
    .post("/canned-replies", async (c) =>
      c.json(await replies.save(await parseBody(c, cannedReplyBodySchema))),
    )
    .put("/canned-replies/:id", async (c) =>
      c.json(await replies.save(await parseBody(c, cannedReplyBodySchema), c.req.param("id"))),
    )
    .delete("/canned-replies/:id", async (c) => {
      await replies.remove(c.req.param("id"));
      return c.json({ ok: true });
    });
}
