/**
 * 把连接的行转成 protocol 的类型：网页的 `Connection`（不带凭证的值），任务下发时和改动连接之后交给 runner 的 `JobMcpTool`，
 * 以及连接工具交给模型时的名字。`Date` 转毫秒只在这里做。
 */
import { createHash } from "node:crypto";
import { type JobMcpTool, MCP_TOOL_NAME_MAX, mcpToolName } from "@minibot/protocol";
import type { Connection, ConnectionStatus, Owner } from "@minibot/protocol/api";
import type { ConnectionRow, SecretState } from "./connections.repository.ts";
import type { McpToolInfo } from "./mcp-client.ts";
import { secretRefs } from "./rules.ts";

/** 归属在接口里的写法：`ownerBotId` 为空是团队共享的。 */
export const presentOwner = (ownerBotId: string | null): Owner =>
  ownerBotId === null ? { kind: "team" } : { kind: "bot", botId: ownerBotId };

/**
 * 同一个 Bot 能用的工具交给模型时的名字：按 `mcpToolName` 生成，和前面的重名时同样截短加哈希（PRD X-6）。
 * @param pairs 连接名和工具原名，按交给模型的顺序
 */
export function modelNames(pairs: { connection: string; tool: string }[]): string[] {
  const used = new Set<string>();
  return pairs.map(({ connection, tool }) => {
    const hash = createHash("sha256").update(`${connection}\n${tool}`).digest("hex");
    let name = mcpToolName(connection, tool, hash);
    if (used.has(name)) name = `${name.slice(0, MCP_TOOL_NAME_MAX - 9)}_${hash.slice(0, 8)}`;
    used.add(name);
    return name;
  });
}

/** 供成员核对的连接地址。路径、查询参数和 URL 的用户信息都可能含旧版内联凭证。 */
export function connectionOrigin(raw: string): string {
  const url = URL.parse(raw);
  return url && (url.protocol === "https:" || url.protocol === "http:") ? url.origin : "";
}

/** 一条连接的可展示设置。凭证名称另列，请求头只显示名称。 */
export function presentTransport(
  row: Pick<ConnectionRow, "url" | "headers">,
): Connection["transport"] {
  return {
    url: connectionOrigin(row.url),
    headers: Object.fromEntries(Object.keys(row.headers).map((name) => [name, "***"])),
  };
}

/**
 * 网页里的一条连接（`GET /api/connections`）。
 * @param extra 行里没有的：`status` 是进程里的状态（`error` 只在出错时写进结果）；`secrets` 是这条连接填过的凭证；
 *   `tools` 是本进程核验过的工具清单；`card` 是状态为等待凭证时最近那张还在等的卡片在哪
 */
export function presentConnection(
  row: ConnectionRow,
  extra: {
    status: { status: ConnectionStatus; error?: string | undefined };
    secrets: SecretState[];
    tools: McpToolInfo[];
    card?: { chatId: string; messageId: string } | undefined;
  },
): Connection {
  const { status } = extra;
  const names = modelNames(extra.tools.map((t) => ({ connection: row.name, tool: t.name })));
  return {
    id: row.id,
    name: row.name,
    owner: presentOwner(row.ownerBotId),
    transport: presentTransport(row),
    enabled: row.enabled,
    status: status.status,
    ...(status.status === "error" && status.error && { error: status.error }),
    secrets: secretRefs(row.headers).map((name) => {
      const s = extra.secrets.find((m) => m.name === name);
      return s
        ? {
            name,
            filled: true,
            ...(s.filledBy && { filledBy: s.filledBy }),
            filledAt: s.filledAt.getTime(),
          }
        : { name, filled: false };
    }),
    tools: extra.tools.map((t, i) => ({
      name: t.name,
      ...(t.description && { description: t.description }),
      modelName: names[i]!,
    })),
    ...(extra.card && { card: extra.card }),
    updatedAt: row.updatedAt.getTime(),
  };
}

/**
 * 一个 Bot 能用的连接工具，交给 runner：工具名按 `modelNames` 生成。
 * @param entries 连接和它提供的工具，按交给模型的顺序
 */
export function presentJobMcpTools(
  entries: { row: Pick<ConnectionRow, "id" | "name">; tool: McpToolInfo }[],
): JobMcpTool[] {
  const names = modelNames(
    entries.map(({ row, tool }) => ({ connection: row.name, tool: tool.name })),
  );
  return entries.map(({ row, tool }, i) => ({
    name: names[i]!,
    connectionId: row.id,
    description: tool.description ?? "",
    parameters: tool.inputSchema,
    ...(tool.readOnly && { readOnly: true }),
    connection: row.name,
    tool: tool.name,
  }));
}
