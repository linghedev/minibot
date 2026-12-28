/** 登录成员共享术语，所有写入都使用同一套字段校验。 */
import { termSchema } from "@minibot/protocol/api";
import { Hono } from "hono";
import { parseBody } from "#core/http/body.ts";
import type { ApiEnv } from "#core/http/env.ts";
import type { GlossaryService } from "./glossary.service.ts";

/** 只接收成员确认后的条目，提取用的原文留在浏览器。 */
export function createGlossaryRoutes(service: GlossaryService) {
  return new Hono<ApiEnv>()
    .get("/glossary", async (c) => c.json(await service.list()))
    .post("/glossary", async (c) => c.json(await service.save(await parseBody(c, termSchema))))
    .patch("/glossary/:id", async (c) =>
      c.json(await service.save(await parseBody(c, termSchema), c.req.param("id"))),
    )
    .delete("/glossary/:id", async (c) => {
      await service.remove(c.req.param("id"));
      return c.json({ ok: true });
    });
}
