/** 发布说明只供登录成员使用，发布人由会话确定。 */
import { Hono } from "hono";
import { publishReleaseSchema, releaseScopeSchema } from "@minibot/protocol/api";
import { parseBody } from "#core/http/body.ts";
import { currentMember, type ApiEnv } from "#core/http/env.ts";
import type { createReleaseService } from "./releases.service.ts";
/** 生成草稿和正式发布分开，预览不会写库。 */
export function createReleaseRoutes(service: ReturnType<typeof createReleaseService>) {
  return new Hono<ApiEnv>()
    .get("/releases", async (c) => c.json(await service.history()))
    .get("/releases/sources", async (c) => c.json(await service.sources()))
    .post("/releases/draft", async (c) =>
      c.json(await service.draft(await parseBody(c, releaseScopeSchema))),
    )
    .post("/releases", async (c) =>
      c.json(
        await service.publish(await parseBody(c, publishReleaseSchema), currentMember(c).name),
      ),
    );
}
