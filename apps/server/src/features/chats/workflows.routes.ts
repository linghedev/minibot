/** 团队看板和流水线接口，启动时记录当前成员。 */
import { workflowSchema, startWorkflowSchema } from "@minibot/protocol/api";
import { Hono } from "hono";
import { parseBody } from "#core/http/body.ts";
import { type ApiEnv, currentMember } from "#core/http/env.ts";
import type { createWorkflows } from "./workflows.service.ts";

/** 定义保存和启动相互独立，可以直接提交一次性定义。 */
export function createWorkflowRoutes(service: ReturnType<typeof createWorkflows>) {
  return new Hono<ApiEnv>()
    .get("/board", async (c) => c.json(await service.board()))
    .get("/workflows", async (c) => c.json(await service.list()))
    .post("/workflows", async (c) => c.json(await service.save(await parseBody(c, workflowSchema))))
    .post("/workflow-runs", async (c) =>
      c.json(await service.start(await parseBody(c, startWorkflowSchema), currentMember(c).id)),
    )
    .get("/workflow-runs/:id", async (c) => c.json(await service.get(c.req.param("id"))));
}
