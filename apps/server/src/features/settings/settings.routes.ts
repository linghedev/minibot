/**
 * 设置接口负责读取和更新团队配置、更换加入密钥，以及按任务令牌调用团队的网页服务。
 * 请求体由 protocol 的 schema 校验；业务规则在 `settings.service.ts`。
 * 响应里的 `serverUrl` 在没设 `MINIBOT_URL` 时按这次请求的请求头推断，所以把取请求头的函数交给 service。
 */
import { webToolRequestSchema } from "@minibot/protocol";
import type { Hub } from "#core/hub/hub.ts";
import { runnerJob } from "#core/http/runner-job.ts";
import { type Settings, updateSettingsBodySchema } from "@minibot/protocol/api";
import { Hono } from "hono";
import { parseBody } from "#core/http/body.ts";
import type { ApiContext, ApiEnv } from "#core/http/env.ts";
import type { RequestHeader, SettingsService } from "./settings.service.ts";

const headerOf =
  (c: ApiContext): RequestHeader =>
  (name) =>
    c.req.header(name);

/** 团队配置需要登录，网页工具请求使用任务令牌。 */
export function createSettingsRoutes(settings: SettingsService, hub: Hub) {
  return new Hono<ApiEnv>()
    .post("/runner/web", async (c) => {
      runnerJob(c, hub);
      const input = await parseBody(c, webToolRequestSchema);
      return c.json(await settings.webQuery(input, c.req.raw.signal));
    })
    .get("/settings", async (c) => c.json((await settings.read(headerOf(c))) satisfies Settings))
    .patch("/settings", async (c) => {
      const body = await parseBody(c, updateSettingsBodySchema);
      return c.json((await settings.update(body, headerOf(c))) satisfies Settings);
    })
    .post("/settings/join-key", async (c) =>
      c.json((await settings.rotateJoinKey(headerOf(c))) satisfies Settings),
    );
}
