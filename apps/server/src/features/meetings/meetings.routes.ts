/** 已登录成员共享会议历史和逐条审核接口。 */
import { createMeetingSchema, reviewMeetingSchema } from "@minibot/protocol/api";
import { Hono } from "hono";
import type { ApiEnv } from "#core/http/env.ts";
import { parseBody } from "#core/http/body.ts";
import type { createMeetingsService } from "./meetings.service.ts";

/** 路径参数按文本主键查询。 */
export function createMeetingsRoutes(service: ReturnType<typeof createMeetingsService>) {
  return new Hono<ApiEnv>()
    .get("/meetings", async (c) => c.json(await service.list()))
    .post("/meetings", async (c) =>
      c.json(await service.create(await parseBody(c, createMeetingSchema))),
    )
    .get("/meetings/:id", async (c) => c.json(await service.get(c.req.param("id"))))
    .patch("/meetings/:id", async (c) =>
      c.json(await service.review(c.req.param("id"), await parseBody(c, reviewMeetingSchema))),
    );
}
