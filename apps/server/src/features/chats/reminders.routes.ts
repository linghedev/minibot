/** 消息提醒接口。路径中的 id 是原消息，成员身份来自当前会话。 */
import { reminderBodySchema } from "@minibot/protocol/api";
import { Hono } from "hono";
import { parseBody } from "#core/http/body.ts";
import { type ApiEnv, currentMember } from "#core/http/env.ts";
import type { createReminderService } from "./reminders.service.ts";

/** 挂在需要登录的 /api 下。 */
export function createReminderRoutes(service: ReturnType<typeof createReminderService>) {
  return new Hono<ApiEnv>()
    .get("/reminders", async (c) => {
      c.header("Cache-Control", "private, no-store");
      return c.json(await service.list(currentMember(c).id));
    })
    .put("/reminders/:id", async (c) => {
      const { dueAt } = await parseBody(c, reminderBodySchema);
      await service.set(currentMember(c).id, c.req.param("id"), dueAt);
      return c.json({ ok: true });
    })
    .delete("/reminders/:id", async (c) => {
      await service.cancel(currentMember(c).id, c.req.param("id"));
      return c.json({ ok: true });
    });
}
