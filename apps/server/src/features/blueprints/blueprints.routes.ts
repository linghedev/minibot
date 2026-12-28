/** 模板中心的登录接口。预览不创建资源，实例化重新检查模型和定时配置。 */
import { blueprintSchema, instantiateSchema } from "@minibot/protocol/api";
import { Hono } from "hono";
import { parseBody } from "#core/http/body.ts";
import { type ApiEnv, currentMember } from "#core/http/env.ts";
import type { createBlueprintService } from "./blueprints.service.ts";
import { catalog } from "./catalog.ts";

/** 单个 Bot 和团队共用实例化入口，由模板类型决定是否建群。 */
export function createBlueprintRoutes(service: ReturnType<typeof createBlueprintService>) {
  return new Hono<ApiEnv>()
    .get("/blueprints", (c) => c.json(catalog))
    .get("/blueprints/bots/:id", async (c) =>
      c.json(await service.exportTemplate("bot", c.req.param("id"))),
    )
    .get("/blueprints/chats/:id", async (c) =>
      c.json(await service.exportTemplate("team", c.req.param("id"))),
    )
    .post("/blueprints/preview", async (c) =>
      c.json(await service.preview(await parseBody(c, blueprintSchema))),
    )
    .post("/blueprints/instantiate", async (c) =>
      c.json(await service.instantiate(await parseBody(c, instantiateSchema), currentMember(c).id)),
    );
}
