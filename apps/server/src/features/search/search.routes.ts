/** 搜索与团队资料库共用登录中间件，外部分享链接不能调用。 */
import { globalSearchSchema } from "@minibot/protocol/api";
import { Hono } from "hono";
import type { Db } from "#core/db/client.ts";
import { parseQuery } from "#core/http/body.ts";
import type { ApiEnv } from "#core/http/env.ts";
import type { FilesService } from "#features/files/files.service.ts";
import { searchTeam } from "./search.service.ts";

/** 仅供已登录的团队成员检索。 */
export function createSearchRoutes(db: Db, files: FilesService) {
  return new Hono<ApiEnv>().get("/search", async (c) => {
    const query = parseQuery(c, globalSearchSchema);
    c.header("Cache-Control", "private, no-store");
    return c.json(await searchTeam(db, files, query, c.req.raw.signal));
  });
}
