/** 登录成员共享事故，署名只取当前会话。 */
import { createIncidentSchema, incidentActionSchema } from "@minibot/protocol/api";
import { Hono } from "hono";
import { parseBody } from "#core/http/body.ts";
import { currentMember, type ApiEnv } from "#core/http/env.ts";
import type { createIncidentsService } from "./incidents.service.ts";

/** 登记和追加都返回更新后的完整事故。 */
export function createIncidentsRoutes(service: ReturnType<typeof createIncidentsService>) {
  return new Hono<ApiEnv>()
    .get("/incidents", async (c) => c.json(await service.list()))
    .post("/incidents", async (c) =>
      c.json(await service.create(await parseBody(c, createIncidentSchema))),
    )
    .post("/incidents/:id/actions", async (c) =>
      c.json(
        await service.append(
          c.req.param("id"),
          await parseBody(c, incidentActionSchema),
          currentMember(c).name,
        ),
      ),
    );
}
