/** 团队产物和归档只对登录成员开放。 */
import { artifactProjectSchema } from "@minibot/protocol/api";
import { Hono } from "hono";
import { parseBody } from "#core/http/body.ts";
import type { ApiEnv } from "#core/http/env.ts";
import type { createArtifactsService } from "./artifacts.service.ts";

/** 分享链接使用与列表相同的团队会话。 */
export function createArtifactsRoutes(service: ReturnType<typeof createArtifactsService>) {
  return new Hono<ApiEnv>()
    .get("/artifacts", async (c) => c.json(await service.list()))
    .put("/artifacts/project", async (c) => {
      await service.assign(await parseBody(c, artifactProjectSchema));
      return c.json({ ok: true });
    });
}
