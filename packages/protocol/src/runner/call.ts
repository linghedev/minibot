/**
 * 由 server 执行的工具：runner 发 `call`，server 回 `result`。工具有 `routine`、`skill`、`mcp`、`team_memory`
 * 和连接（MCP）提供的工具（`mcp_tool`），各自的参数在同目录的 `routine.ts`、`skill.ts`、`mcp.ts`、`team-memory.ts` 里。
 *
 * `call` 和 `result` 是一问一答，不带 `seq`：runner 重连后把还没等到 `result` 的 `call` 原样再发一遍，
 * server 按 `callId` 去重，同一次调用只执行一次。
 *
 * 消息里没列出的字段原样留在解析结果里（`looseObject`）。
 */
import { z } from "zod";
import { readResultSchema } from "#common/results.ts";
import { filled, looseObject } from "#common/fields.ts";
import { sourceReadArgsSchema } from "#common/watch.ts";
import { deviceArgsSchema, DEVICE_FILE_MAX } from "./device.ts";
import { imArgsSchema } from "./im.ts";
import { docArgsSchema } from "./doc.ts";
import { jobMcpToolSchema } from "./job.ts";
import { mcpArgsSchema, mcpToolArgsSchema } from "./mcp.ts";
import { routineArgsSchema } from "./routine.ts";
import { skillArgsSchema } from "./skill.ts";
import { teamMemoryArgsSchema } from "./team-memory.ts";

/** 超过这个长度的 MCP 结果存原文，给模型发送可回读的摘录。 */
export const RESULT_TEXT_MAX = 8000;

/** `result.images` 最多几张。 */
export const RESULT_IMAGES_MAX = 4;

/** `result.images` 里每张图片（解码后）的上限，字节。 */
export const RESULT_IMAGE_MAX_BYTES = 5 * 1024 * 1024;

// 一种工具的 `call`：`tool` 是工具名，`args` 按这种工具的参数校验。
const callOf = <T extends string, A extends z.ZodType>(tool: T, args: A) =>
  looseObject({
    type: z.literal("call"),
    jobId: z.string(),
    callId: filled,
    tool: z.literal(tool),
    args,
  });

/** 会话检索按字面匹配。日期范围包含起点、不含终点，必须提供时区。 */
export const sessionSearchSchema = z
  .strictObject({
    query: z
      .string()
      .trim()
      .min(1)
      .max(100)
      .refine((s) => !s.includes("\0")),
    scope: z.enum(["current", "available"]).optional(),
    from: z.iso.datetime({ offset: true }).optional(),
    until: z.iso.datetime({ offset: true }).optional(),
    before: z
      .string()
      .regex(/^[\w-]{1,128}$/)
      .optional(),
    limit: z.number().int().min(1).max(20).optional(),
  })
  .refine((v) => !v.from || !v.until || Date.parse(v.from) < Date.parse(v.until), "起点要早于终点");

/** 历史正文搜索参数。 */
export type SessionSearchArgs = z.infer<typeof sessionSearchSchema>;

/** 只由服务端根据任务来源确定范围，不允许传入成员、对话或日期。 */
export const teamBriefSchema = z.strictObject({});

// 协作调用编号会写进唯一索引。重连按原编号核对，不能用截短的编号合并两次调用。
const collaborationIds = {
  toolCallId: filled.max(512).refine((id) => !id.includes("\0")),
  botId: filled.max(128).refine((id) => !id.includes("\0")),
};

/**
 * Bot 调用了需要 server 执行的工具。`callId` 由 runner 生成，每次调用不同；重连后补发的 `call` 带着原来的 `callId`。
 * `tool` 和 `args` 一一对应：`tool` 不是这几种的，或者 `args` 不合这种工具的参数，整条不通过。
 */
export const callSchema = z.discriminatedUnion("tool", [
  callOf("device", deviceArgsSchema),
  callOf("delegate_task", looseObject({ ...collaborationIds, task: filled.max(4000) })),
  callOf(
    "message_bot",
    z.strictObject({ ...collaborationIds, text: filled.max(4000), reportBack: z.boolean() }),
  ),
  callOf("im", imArgsSchema),
  callOf("doc", docArgsSchema),
  callOf("routine", routineArgsSchema),
  callOf("source_read", sourceReadArgsSchema),
  callOf("skill", skillArgsSchema),
  callOf("mcp", mcpArgsSchema),
  callOf("mcp_tool", mcpToolArgsSchema),
  callOf("mcp_discover", z.strictObject({})),
  callOf("read_result", readResultSchema),
  callOf("session_search", sessionSearchSchema),
  callOf("team_brief", teamBriefSchema),
  callOf("team_memory", teamMemoryArgsSchema),
]);

/** 需要 server 执行的一次工具调用，见 `callSchema`。 */
export type Call = z.infer<typeof callSchema>;

/** 由 server 执行的工具。 */
export type CallTool = Call["tool"];

/** 每种由 server 执行的工具和它的参数。`call` 的 `tool` 是这里的键。 */
export type CallArgs = { [T in CallTool]: Extract<Call, { tool: T }>["args"] };

/** 工具结果里的一张图片（MCP 工具可能返回图片）。`data` 是 base64，`mime` 如 `image/png`。 */
export const resultImageSchema = looseObject({ mime: z.string(), data: z.string() });

/** 工具结果里的一张图片，见 `resultImageSchema`。 */
export type ResultImage = z.infer<typeof resultImageSchema>;

/**
 * 对一次 `call` 的回复。`content` 和 `error` 都是给模型看的文字，runner 原样作为工具结果。
 * MCP 工具的结果：文字部分拼成 `content`（大结果由 server 保存并附回读编号），图片放进 `images`
 * （最多 `RESULT_IMAGES_MAX` 张，每张不超过 `RESULT_IMAGE_MAX_BYTES`，多的丢掉并在文字里写明）；
 * MCP 服务报告出错（`isError`）时是 `ok: false`，`error` 是它给的文字。
 * `mcpTools` 只有 `mcp` 工具改动了连接时才有：这个 Bot 现在能用的全部连接工具，runner 在这次任务里换上（D5）。
 */
export const resultSchema = z.discriminatedUnion("ok", [
  looseObject({
    type: z.literal("result"),
    callId: filled,
    ok: z.literal(true),
    content: z.string(),
    images: z.array(resultImageSchema).optional(),
    deviceFile: z
      .strictObject({
        operationId: z.uuid(),
        name: z.string().min(1).max(255),
        size: z.number().int().min(0).max(DEVICE_FILE_MAX),
        digest: z.string().regex(/^[a-f0-9]{64}$/),
      })
      .optional(),
    mcpTools: z.array(jobMcpToolSchema).optional(),
  }),
  looseObject({
    type: z.literal("result"),
    callId: filled,
    ok: z.literal(false),
    error: z.string(),
  }),
]);

/** 对一次 `call` 的回复，见 `resultSchema`。 */
export type Result = z.infer<typeof resultSchema>;
