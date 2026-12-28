/** 团队登录成员共享数据表，修改人只从会话读取。 */
import { Hono } from "hono";
import { tableChangeSchema } from "@minibot/protocol/api";
import { currentMember, type ApiEnv } from "#core/http/env.ts";
import { parseBody } from "#core/http/body.ts";
import type { TablesService } from "./tables.service.ts";
/** 写入响应只包含本次实际修改的行。 */
export function createTablesRoutes(tables: TablesService) {
  return new Hono<ApiEnv>()
    .get("/tables", async (c) => c.json(await tables.list()))
    .post("/tables", async (c) =>
      c.json(await tables.change(await parseBody(c, tableChangeSchema), currentMember(c))),
    );
}
