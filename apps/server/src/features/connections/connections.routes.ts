/**
 * 连接（MCP）的接口（D5），挂在 `/api` 下：`GET /connections` 只读列出（不带凭证的值），`PUT /connections/:id/secrets/:name`
 * 成员填凭证（连接上唯一的写接口）。`mcp` 工具和连接工具的调用走 `call`，处理函数在 `mcp.tool.ts`、`mcp-tool.tool.ts`。
 * 凭证的值原样保存（不去首尾空白）。服务层检查连接的发送目标，失败时不回显凭证。
 * 请求体用 `@minibot/protocol/api` 的 `fillSecretBodySchema` 校验。
 */
import { type Connection, fillSecretBodySchema, type Ok } from "@minibot/protocol/api";
import { Hono } from "hono";
import { parseBody } from "#core/http/body.ts";
import { type ApiEnv, currentMember } from "#core/http/env.ts";
import type { ConnectionsService } from "./connections.service.ts";

/** 连接的接口。 */
export function createConnectionsRoutes(connections: ConnectionsService) {
  return new Hono<ApiEnv>()
    .get("/connections", async (c) => c.json((await connections.list()) satisfies Connection[]))
    .put("/connections/:id/secrets/:name", async (c) => {
      const member = currentMember(c);
      const { value } = await parseBody(c, fillSecretBodySchema);
      await connections.fillSecret(c.req.param("id"), c.req.param("name"), value, member.id);
      return c.json({ ok: true } satisfies Ok);
    });
}
