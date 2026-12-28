/** 登录成员共用的需求收录和评估接口。 */
import { createRequestSchema, updateRequestSchema } from "@minibot/protocol/api";
import { Hono } from "hono";
import { parseBody } from "#core/http/body.ts";
import type { ApiEnv } from "#core/http/env.ts";
import type { createRequestsService } from "./requests.service.ts";

/** 需求编号不存在时由服务返回未找到。 */
export function createRequestsRoutes(service: ReturnType<typeof createRequestsService>) {
  return new Hono<ApiEnv>()
    .get("/requests", async (c) => c.json(await service.list()))
    .post("/requests", async (c) =>
      c.json(await service.create(await parseBody(c, createRequestSchema))),
    )
    .patch("/requests/:id", async (c) =>
      c.json(await service.update(c.req.param("id"), await parseBody(c, updateRequestSchema))),
    );
}
