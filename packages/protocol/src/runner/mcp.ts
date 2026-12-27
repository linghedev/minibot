/**
 * 连接（MCP，D5）：`mcp` 工具的参数、调用连接提供的工具（`mcp_tool`）的参数，以及这些工具交给模型时的名字。
 *
 * 参数里没列出的字段原样留在解析结果里（`looseObject`）。
 */
import { z } from "zod";
import { filled, looseObject } from "#common/fields.ts";
import { ownerArgSchema } from "./skill.ts";

/** MCP 工具交给模型时的名字前缀（D5）。 */
export const MCP_TOOL_PREFIX = "mcp__";

/** MCP 工具交给模型的名字最多几个字符。各家模型接口对工具名的限制里最严的是 64 个字符、只能有字母数字 `_` `-`。 */
export const MCP_TOOL_NAME_MAX = 64;

const clean = (text: string) => text.replace(/[^A-Za-z0-9_-]/g, "_");

/**
 * 连接（MCP）的一个工具交给模型时的名字：`mcp__<连接名>__<工具名>`。两段里字母、数字、`_`、`-` 以外的字符换成 `_`；
 * 整个名字超过 `MCP_TOOL_NAME_MAX` 时截短，末尾换成原名的 8 位哈希（`hash` 由调用方给，server 用 sha256 的前 8 位十六进制），
 * 这样截短后也不会重名。同一个 Bot 能用的工具里，Bot 自己的连接和团队共享的连接同名时，只给它自己的那条（和技能一样）。
 * @param hash 对 `连接名\n工具名` 求的哈希，只在需要截短时用到
 */
export function mcpToolName(connection: string, tool: string, hash: string): string {
  const full = `${MCP_TOOL_PREFIX}${clean(connection)}__${clean(tool)}`;
  if (full.length <= MCP_TOOL_NAME_MAX) return full;
  return `${full.slice(0, MCP_TOOL_NAME_MAX - 9)}_${hash.slice(0, 8)}`;
}

// 请求头、凭证说明：值都是字符串。
const stringRecord = z.record(z.string(), z.string());

/**
 * 一条连接怎么连（D5）：远程 MCP 服务的地址和请求头。请求头的值可以写 `${secret:NAME}`（要成员填的凭证）或者直接写的值，
 * server 保存原文、用到时才展开。
 */
export const mcpTransportArgsSchema = looseObject({
  url: filled,
  headers: stringRecord.optional(),
});

/** 一条连接怎么连，见 `mcpTransportArgsSchema`。 */
export type McpTransportArgs = z.infer<typeof mcpTransportArgsSchema>;

// 按名称找一条连接：`owner` 不写时按同名时的优先级找。
const named = { name: filled, owner: ownerArgSchema.optional() };

/**
 * `mcp` 工具的参数（D5）。`name` 是连接的名称，同一归属下唯一；`owner` 的含义同 `SkillArgs`（`add` 不写是 `bot`）。
 * - `add`：新建并立即去连。引用了还没填的 `${secret:…}` 时状态是「等待凭证」，server 在回复里为每条加一张凭证卡片。
 * - `update`：只带要改的部分；`transport` 整个替换（要改请求头就把完整的 `transport` 再写一遍）。
 * - `request_secret`：再要一张卡片，用来换凭证。`secret` 是凭证的名称，`hint` 是一句去哪里拿。
 * - `secretHints`：`add`、`update` 时给新引用的凭证各写一句去哪里拿（键是凭证的名称），写在凭证卡片上。
 * - 改动成功后 server 在 `result.mcpTools` 里带回这个 Bot 现在能用的全部连接工具，runner 在这次任务里换上。
 */
export const mcpArgsSchema = z.discriminatedUnion("action", [
  looseObject({
    action: z.literal("add"),
    ...named,
    transport: mcpTransportArgsSchema,
    secretHints: stringRecord.optional(),
  }),
  looseObject({ action: z.literal("list") }),
  looseObject({
    action: z.literal("update"),
    ...named,
    transport: mcpTransportArgsSchema.optional(),
    rename: filled.optional(),
    secretHints: stringRecord.optional(),
  }),
  looseObject({ action: z.enum(["remove", "enable", "disable", "reconnect"]), ...named }),
  looseObject({
    action: z.literal("request_secret"),
    ...named,
    secret: filled,
    hint: z.string().optional(),
  }),
]);

/** `mcp` 工具的参数，各个动作见 `mcpArgsSchema`。 */
export type McpArgs = z.infer<typeof mcpArgsSchema>;

/**
 * 调用连接（MCP）提供的一个工具（D5）。`name` 是 `job.mcpTools` 里的 `name`（交给模型的名字），server 按这次任务下发的清单
 * 找到是哪条连接的哪个工具；`arguments` 原样交给 MCP 服务，只要求是一个对象（不能是数组）。
 */
export const mcpToolArgsSchema = looseObject({
  name: filled,
  arguments: z.record(z.string(), z.unknown()),
  toolCallId: filled.optional(),
});

/** 调用连接提供的一个工具的参数，见 `mcpToolArgsSchema`。 */
export type McpToolArgs = z.infer<typeof mcpToolArgsSchema>;
