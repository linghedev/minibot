/** 登录成员共享发布检查，写入时从会话取得署名。 */
import { releaseChangeSchema } from "@minibot/protocol/api";
import { Hono } from "hono";
import type { Db } from "#core/db/client.ts";
import { parseBody } from "#core/http/body.ts";
import { currentMember, type ApiEnv } from "#core/http/env.ts";
import { changeRelease, listReleases } from "./release-checks.service.ts";

/** 挂在需要登录的接口下。 */
export function createReleaseRoutes(db: Db) {
  return new Hono<ApiEnv>()
    .get("/release-checks", async (c) => c.json(await listReleases(db)))
    .post("/release-checks", async (c) =>
      c.json(await changeRelease(db, currentMember(c), await parseBody(c, releaseChangeSchema))),
    );
}
