/** 登录后可浏览团队工时，写入身份只从会话读取。 */
import { timeLogBodySchema } from "@minibot/protocol/api";
import { Hono } from "hono";
import { currentMember, type ApiEnv } from "#core/http/env.ts";
import { parseBody } from "#core/http/body.ts";
import type { createTimeLogService } from "./time-logs.service.ts";
/** 挂在 /api 下，修改时提交整条记录。 */
export function createTimeLogRoutes(logs: ReturnType<typeof createTimeLogService>) {
  return new Hono<ApiEnv>()
    .get("/time-logs", async (c) => c.json(await logs.list()))
    .post("/time-logs", async (c) =>
      c.json(await logs.add(currentMember(c), await parseBody(c, timeLogBodySchema))),
    )
    .put("/time-logs/:id", async (c) =>
      c.json(
        await logs.change(
          currentMember(c).id,
          c.req.param("id"),
          await parseBody(c, timeLogBodySchema),
        ),
      ),
    )
    .delete("/time-logs/:id", async (c) =>
      c.json(await logs.change(currentMember(c).id, c.req.param("id"))),
    );
}
