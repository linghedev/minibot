/** 登录成员通过团队接口查看、新建或逐项修改议程。 */
import { agendaChangeSchema, createAgendaSchema } from "@minibot/protocol/api";
import { Hono } from "hono";
import { parseBody } from "#core/http/body.ts";
import type { ApiEnv } from "#core/http/env.ts";
import type { createAgendaService } from "./agendas.service.ts";

/** 挂在已验证登录的 /api 下。 */
export function createAgendaRoutes(service: ReturnType<typeof createAgendaService>) {
  return new Hono<ApiEnv>()
    .get("/agendas", async (c) => c.json(await service.list()))
    .post("/agendas", async (c) =>
      c.json(await service.create(await parseBody(c, createAgendaSchema))),
    )
    .patch("/agendas/:id", async (c) =>
      c.json(await service.change(c.req.param("id"), await parseBody(c, agendaChangeSchema))),
    );
}
