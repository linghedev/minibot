/** 团队代码片段接口，只存取文本。 */
import { Hono } from "hono";
import { createSnippetBodySchema, snippetBodySchema } from "@minibot/protocol/api";
import { parseBody } from "#core/http/body.ts";
import type { ApiEnv } from "#core/http/env.ts";
import type { SnippetsService } from "./snippets.service.ts";

/** 挂在成员登录校验之后。 */
export function createSnippetsRoutes(service: SnippetsService) {
  return new Hono<ApiEnv>()
    .get("/snippets", async (c) => c.json(await service.list()))
    .post("/snippets", async (c) => {
      await service.create(await parseBody(c, createSnippetBodySchema));
      return c.json({ ok: true });
    })
    .put("/snippets/:id", async (c) => {
      await service.update(c.req.param("id"), await parseBody(c, snippetBodySchema));
      return c.json({ ok: true });
    })
    .delete("/snippets/:id", async (c) => {
      await service.remove(c.req.param("id"));
      return c.json({ ok: true });
    });
}
