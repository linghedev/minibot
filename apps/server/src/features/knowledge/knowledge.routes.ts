/** 团队成员管理知识库、文档与 Bot 的绑定。 */
import { Hono } from "hono";
import {
  createKnowledgeSchema,
  knowledgeInputSchema,
  knowledgeBindingSchema,
} from "@minibot/protocol/api";
import { parseBody } from "#core/http/body.ts";
import type { ApiEnv } from "#core/http/env.ts";
import type { KnowledgeService } from "./knowledge.service.ts";

/** 挂在需要登录的团队接口下。 */
export function createKnowledgeRoutes(service: KnowledgeService) {
  return new Hono<ApiEnv>()
    .get("/knowledge", async (c) => c.json(await service.list()))
    .post("/knowledge", async (c) =>
      c.json(await service.create((await parseBody(c, createKnowledgeSchema)).name)),
    )
    .post("/knowledge/:id/documents", async (c) =>
      c.json(await service.add(c.req.param("id"), await parseBody(c, knowledgeInputSchema))),
    )
    .get("/knowledge/documents/:id", async (c) => c.json(await service.read(c.req.param("id"))))
    .delete("/knowledge/documents/:id", async (c) => {
      await service.remove(c.req.param("id"));
      return c.json({ ok: true });
    })
    .patch("/knowledge/:id/bindings", async (c) => {
      const { botId, bound } = await parseBody(c, knowledgeBindingSchema);
      await service.bind(c.req.param("id"), botId, bound);
      return c.json({ ok: true });
    });
}
