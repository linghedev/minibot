/**
 * 成果的接口（D2），挂在 `/api` 下：`GET /deliverables`（全团队）、`GET /bots/:id/deliverables`（一个 Bot 的）、`DELETE /deliverables/:id`，
 * 以及 runner 交付文件的入口 `POST /runner/deliver`（任务令牌鉴权，`@minibot/protocol` 的 `DELIVER_PATH`）。
 * 文件的下载和预览在 `files.routes.ts`。查询参数用 `@minibot/protocol/api` 里的 schema 校验；交付时的请求头由 `deliverables.service.ts` 校验。
 */
import type { DeliverResponse } from "@minibot/protocol";
import { type Deliverable, deliverablesQuerySchema, type Ok } from "@minibot/protocol/api";
import { Hono } from "hono";
import { parseQuery } from "#core/http/body.ts";
import type { ApiEnv } from "#core/http/env.ts";
import { runnerJob } from "#core/http/runner-job.ts";
import type { Hub } from "#core/hub/hub.ts";
import type { DeliverablesService } from "./deliverables.service.ts";

/**
 * 成果的四个接口。
 * @param hub 认 runner 的任务令牌（`runnerJob`）
 */
export function createDeliverablesRoutes(deliverables: DeliverablesService, hub: Hub) {
  return new Hono<ApiEnv>()
    .get("/deliverables", async (c) => {
      const query = parseQuery(c, deliverablesQuerySchema);
      return c.json((await deliverables.list(query)) satisfies Deliverable[]);
    })
    .get("/bots/:id/deliverables", async (c) => {
      const query = parseQuery(c, deliverablesQuerySchema);
      return c.json((await deliverables.list(query, c.req.param("id"))) satisfies Deliverable[]);
    })
    .delete("/deliverables/:id", async (c) => {
      await deliverables.remove(c.req.param("id"));
      return c.json({ ok: true } satisfies Ok);
    })
    .post("/runner/deliver", async (c) => {
      const job = runnerJob(c, hub);
      const delivered = await deliverables.deliver(job, {
        fileName: c.req.header("x-file-name"),
        toolCallId: c.req.header("x-tool-call-id"),
        note: c.req.header("x-note"),
        size: Number(c.req.header("content-length")),
        body: c.req.raw.body ?? new Uint8Array(),
      });
      return c.json(delivered satisfies DeliverResponse);
    });
}
