/** 已登录成员共用的阻塞列表、新建和解除接口。 */
import { createBlockerSchema, resolveBlockerSchema } from "@minibot/protocol/api";
import { Hono } from "hono";
import { parseBody } from "#core/http/body.ts";
import type { ApiEnv } from "#core/http/env.ts";
import type { createBlockersService } from "./blockers.service.ts";

/** 修改成功后客户端重新读取列表。 */
export function createBlockersRoutes(service: ReturnType<typeof createBlockersService>) {
  return new Hono<ApiEnv>()
    .get("/blockers", async (c) => c.json(await service.list()))
    .post("/blockers", async (c) => {
      await service.create(await parseBody(c, createBlockerSchema));
      return c.json({ ok: true });
    })
    .post("/blockers/:id/resolve", async (c) => {
      const { result } = await parseBody(c, resolveBlockerSchema);
      await service.resolve(c.req.param("id"), result);
      return c.json({ ok: true });
    });
}
