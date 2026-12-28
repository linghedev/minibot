/**
 * 一次任务：server 下发的 `job`，以及执行中的插话 `steer` 和停止 `abort`。任务执行中的事件和结束见 `events.ts`。
 *
 * 消息里没列出的字段原样留在解析结果里（`looseObject`）。`JobModel` 靠这一点把 pi 模型目录里的其余字段带给 runner，
 * 所以只有它的类型上也带着其余字段。
 */
import { z } from "zod";
import { count, filled, looseObject } from "#common/fields.ts";
import { taskDeviceTargetsSchema } from "#common/device-selection.ts";
import { thinkingSchema } from "#common/thinking.ts";
import { skillNameSchema } from "#common/pi.ts";
import { ownerArgSchema } from "./skill.ts";

/**
 * 模型的元数据，取自 server 上 pi 的模型目录，去掉了 `headers`。runner 原样交给 pi，
 * 自己只读 `contextWindow` 和 `input`（`input` 里有 `image` 表示这个模型支持图片输入，D7 据此决定图片附件给不给模型看）；
 * 转发时 server 按 `provider` 和 `id` 重新查一次，不信任这里的其他字段。
 */
export const jobModelSchema = looseObject({
  provider: z.string(),
  id: z.string(),
  contextWindow: count,
  input: z.array(z.string()).optional(),
}).catchall(z.unknown());

/** 模型的元数据，见 `jobModelSchema`。列出的字段以外，pi 模型目录里的其余字段也在里面（`[k: string]: unknown`）。 */
export type JobModel = z.infer<typeof jobModelSchema>;

/** 这个 Bot 能用的一条技能（D4），只有名称和说明，写进系统提示词；正文等它用 `skill` 的 `use` 时再取。 */
export const jobSkillSchema = looseObject({
  name: z.string(),
  description: z.string(),
  owner: ownerArgSchema,
});

/** 这个 Bot 能用的一条技能，见 `jobSkillSchema`。 */
export type JobSkill = z.infer<typeof jobSkillSchema>;

/**
 * 这个 Bot 这次任务能用的一个连接（MCP）工具（D5）。`name` 是交给模型的名字（`mcpToolName` 生成，带连接的名称，不和别的工具重名）；
 * `description` 和 `parameters`（JSON Schema）取自 MCP 服务；`connection`、`tool` 是连接的名称和 MCP 服务给的原名，写进说明里给模型看；
 * `connectionId` 标识连接，server 用它记录来源，runner 在同一连接里按只读提示安排并发。
 */
export const jobMcpToolSchema = looseObject({
  name: z.string(),
  connectionId: z.string(),
  readOnly: z.boolean().optional(),
  description: z.string(),
  parameters: z.record(z.string(), z.unknown()),
  connection: z.string(),
  tool: z.string(),
});

/** 这个 Bot 这次任务能用的一个连接工具，见 `jobMcpToolSchema`。 */
export type JobMcpTool = z.infer<typeof jobMcpToolSchema>;

/**
 * 触发这次任务的那条消息里的一个附件（D7）。runner 用 `ATTACHMENT_PATH` 下载到 `attachments/<messageId>/<name>`，
 * 在交给模型的那条消息里写明路径。
 */
export const jobAttachmentSchema = looseObject({
  id: z.string(),
  messageId: z.string(),
  name: z.string(),
  size: count,
  mime: z.string(),
});

/** 任务带的一个附件，见 `jobAttachmentSchema`。 */
export type JobAttachment = z.infer<typeof jobAttachmentSchema>;

/**
 * 一次任务。`token` 用于 `/api/stream` 和「任务令牌的 HTTP 接口」（`http.ts`）鉴权，任务结束后失效；`prompt` 是 server 拼好的用户消息
 * （对话里的新消息加上这次的指令）；`sessionId` 决定 runner 接着哪个会话文件：相同的接着同一段上下文。
 * - `teamMemory`：团队记忆全文。
 * - `botMemory`：这个 Bot 的记忆全文，主本在 server（D1）。runner 把它写成机器上的 `bots/<botId>/memory.md`；
 *   同一个 Bot 在这台机器上还有别的任务在执行时不覆盖（本地的更新），任务结束时有变化就在 `done.memory` 里报回全文。
 * - `skills`：它能用的全部技能的名称和说明（D4）；`mcpTools`：它这次能用的连接工具（D5）；
 *   `attachments`：触发这次任务的消息里的附件（D7，作为背景带上的旧消息里的附件不在这里）。都可以是空数组。
 * - `machineName`：这台机器在 server 上的名称（成员在网页上改过的名字，对话里的「换到了 …」用的也是它）。
 *   runner 写进系统提示词；没有这个字段时用 runner 自己的 `--name`。
 * - `thinking`：这次任务的思考强度，runner 作为 pi 的 `thinkingLevel` 交给主任务（压缩上下文的那次请求不思考）。
 *   Bot 设成「模型默认」、或者这次用的模型不支持思考（pi 模型目录里 `reasoning` 为假）时没有这个字段，等于 `off`。
 */
export const jobSchema = looseObject({
  type: z.literal("job"),
  jobId: z.string(),
  sessionId: z.string(),
  token: z.string(),
  /** 独立协作只交付本次工作，不接受插话或新建例行任务。 */
  independent: z.boolean().optional(),
  machineName: z.string().optional(),
  bot: looseObject({ id: z.string(), name: z.string(), prompt: z.string() }),
  // 只包含这次成员消息允许分派的同事，实际调用时 server 再核对对话成员。
  teammates: z.array(looseObject({ id: z.string(), name: z.string() })).optional(),
  /** 成员在群里唤醒的任务可以公开联系同事。单聊只允许同步分派。 */
  groupCollaboration: z.boolean().optional(),
  model: jobModelSchema,
  /** 仅明确来源的父任务可以请求设备。服务端仍按每次调用重新鉴权。 */
  devices: z.boolean().optional(),
  /** 本次指定的设备上限，空数组表示只能使用工作环境。 */
  deviceTargets: taskDeviceTargetsSchema.optional(),
  /** 派发时本人有在线且已启用电脑操作的设备。只控制工具展示，不能代替单步审批。 */
  computer: z.boolean().optional(),
  thinking: thinkingSchema.optional(),
  teamMemory: z.string(),
  botMemory: z.string(),
  skills: z.array(jobSkillSchema),
  mcpTools: z.array(jobMcpToolSchema),
  // 从本次清单选出的首轮候选。成员点名优先，否则最多提供一个明显匹配的只读工具。
  initialMcpTools: z.array(z.string()).max(3).optional(),
  attachments: z.array(jobAttachmentSchema),
  im: z.boolean().optional(),
  prompt: z.string(),
  // 只识别成员本次输入的命令，不解析背景、引用和附件里的指令。
  skillCommand: skillNameSchema.optional(),
});

/** 一次任务，字段的含义见 `jobSchema`。 */
export type Job = z.infer<typeof jobSchema>;

/**
 * 插话：把 `text` 作为用户消息插进正在执行的任务。消息编号供重连去重和核对送达。
 * `attachments`（D7）是这条插话的消息里的附件，runner 和 `job.attachments` 一样下载、写明路径；之后这次任务可以用
 * `ATTACHMENT_PATH` 下载它们。没有附件时没有这个字段。
 */
export const steerSchema = looseObject({
  type: z.literal("steer"),
  messageId: filled.optional(),
  jobId: z.string(),
  text: z.string(),
  skillCommand: skillNameSchema.optional(),
  attachments: z.array(jobAttachmentSchema).optional(),
});

/** 插话，见 `steerSchema`。 */
export type Steer = z.infer<typeof steerSchema>;

/** 停止任务。任务已结束时 runner 忽略它。 */
export const abortSchema = looseObject({ type: z.literal("abort"), jobId: z.string() });

/** 停止任务，见 `abortSchema`。 */
export type Abort = z.infer<typeof abortSchema>;
