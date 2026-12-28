/** 登录后的团队日历接口。请求体与网页表单共用协议校验。 */
import { calendarBodySchema, calendarStatusSchema } from "@minibot/protocol/api";
import { Hono } from "hono";
import { parseBody } from "#core/http/body.ts";
import type { ApiEnv } from "#core/http/env.ts";
import type { createCalendarService } from "./calendar.service.ts";

/** 列出全部手工记录，新建或修改时返回保存后的记录。 */
export function createCalendarRoutes(service: ReturnType<typeof createCalendarService>) {
  return new Hono<ApiEnv>()
    .get("/calendar", async (c) => c.json(await service.list()))
    .post("/calendar", async (c) =>
      c.json(await service.create(await parseBody(c, calendarBodySchema))),
    )
    .patch("/calendar/:id", async (c) =>
      c.json(
        await service.setDone(c.req.param("id"), (await parseBody(c, calendarStatusSchema)).done),
      ),
    );
}
