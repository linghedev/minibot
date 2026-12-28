/** 全队共用站会列表，提交者只从登录会话取。 */
import { standupBodySchema, standupQuerySchema } from "@minibot/protocol/api";
import { Hono } from "hono";
import { parseBody, parseQuery } from "#core/http/body.ts";
import { type ApiEnv, currentMember } from "#core/http/env.ts";
import type { StandupsService } from "./standups.service.ts";

/** 挂在需要登录的 /api 下。 */
export function createStandupsRoutes(service: StandupsService) {
  return new Hono<ApiEnv>()
    .get("/standups", async (c) =>
      c.json(await service.read(parseQuery(c, standupQuerySchema).day)),
    )
    .put("/standups", async (c) => {
      await service.submit(currentMember(c), await parseBody(c, standupBodySchema));
      return c.json({ ok: true });
    });
}
