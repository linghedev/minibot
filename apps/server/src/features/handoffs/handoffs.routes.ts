/** 团队登录后可查看和发布交接包，署名取自当前会话。 */
import { publishHandoffSchema } from "@minibot/protocol/api";
import { Hono } from "hono";
import { parseBody } from "#core/http/body.ts";
import { currentMember, type ApiEnv } from "#core/http/env.ts";
import type { createHandoffsService } from "./handoffs.service.ts";

/** 草稿留在网页，接口只返回确认发布的内容。 */
export function createHandoffsRoutes(service: ReturnType<typeof createHandoffsService>) {
  return new Hono<ApiEnv>()
    .get("/handoffs", async (c) => c.json(await service.list()))
    .get("/handoffs/:id", async (c) => c.json(await service.read(c.req.param("id"))))
    .post("/handoffs", async (c) =>
      c.json(
        await service.publish(await parseBody(c, publishHandoffSchema), currentMember(c).name),
      ),
    );
}
