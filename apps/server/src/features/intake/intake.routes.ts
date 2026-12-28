/** 仅 fill 下的两个接口允许匿名访问，管理接口沿用团队会话。 */
import { intakeSchema, submissionSchema } from "@minibot/protocol/api";
import { Hono } from "hono";
import { parseBody } from "#core/http/body.ts";
import type { ApiEnv } from "#core/http/env.ts";
import type { createIntakeService } from "./intake.service.ts";

/** 挂到 /api，公开接口始终只返回题目或提交确认。 */
export function createIntakeRoutes(service: ReturnType<typeof createIntakeService>) {
  return new Hono<ApiEnv>()
    .get("/intake", async (c) => c.json(await service.list()))
    .post("/intake", async (c) => c.json(await service.publish(await parseBody(c, intakeSchema))))
    .get("/intake/:id", async (c) => c.json(await service.results(c.req.param("id"))))
    .post("/intake/:id/close", async (c) => {
      await service.close(c.req.param("id"));
      return c.json({ ok: true });
    })
    .get("/fill/:id", async (c) => c.json(await service.read(c.req.param("id"))))
    .post("/fill/:id", async (c) => {
      await service.submit(c.req.param("id"), await parseBody(c, submissionSchema));
      return c.json({ ok: true });
    });
}
