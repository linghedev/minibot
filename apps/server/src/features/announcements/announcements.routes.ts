/** 登录后的公告接口，发布者与确认人均从当前会话读取。 */
import { announcementSchema, announcementVersion, type Ok } from "@minibot/protocol/api";
import { Hono } from "hono";
import { parseBody } from "#core/http/body.ts";
import { currentMember, type ApiEnv } from "#core/http/env.ts";
import type { createAnnouncementService } from "./announcements.service.ts";

/** 挂到团队共用的 /api 下。 */
export function createAnnouncementRoutes(service: ReturnType<typeof createAnnouncementService>) {
  const ok: Ok = { ok: true };
  return new Hono<ApiEnv>()
    .get("/announcements", async (c) => c.json(await service.list(currentMember(c).id)))
    .post("/announcements", async (c) => {
      await service.publish(currentMember(c).id, await parseBody(c, announcementSchema));
      return c.json(ok);
    })
    .patch("/announcements/:id", async (c) => {
      await service.change(currentMember(c).id, c.req.param("id"), {
        kind: "edit",
        draft: await parseBody(c, announcementSchema),
      });
      return c.json(ok);
    })
    .post("/announcements/:id/read", async (c) => {
      await service.change(currentMember(c).id, c.req.param("id"), {
        kind: "read",
        ...(await parseBody(c, announcementVersion)),
      });
      return c.json(ok);
    })
    .post("/announcements/:id/archive", async (c) => {
      await service.change(currentMember(c).id, c.req.param("id"), { kind: "archive" });
      return c.json(ok);
    });
}
