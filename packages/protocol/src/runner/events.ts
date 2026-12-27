/**
 * 任务执行中 runner 报给 server 的事件（`event`）和结束（`done`），以及 server 收到 `done` 后回的 `ack`。
 *
 * `event` 和 `done` 带任务内递增的 `seq`：server 收到 `done` 后回 `ack`，runner 才丢掉这个任务的缓存；断线重连时 server 在 `welcome`
 * 里告诉 runner 每个任务已经收到哪一条，runner 只补发之后的。
 *
 * 消息里没列出的字段原样留在解析结果里（`looseObject`）。
 */
import { z } from "zod";
import { count, looseObject } from "#common/fields.ts";
import { contextSampleSchema } from "#common/context.ts";
import { jobStatusSchema } from "#common/job-status.ts";

/**
 * 任务执行中的一条事件。`delta` 是文字增量，只给网页实时显示；`text` 是一段完整的文字，
 * 与 `tool_start`、`tool_end` 一起组成 server 入库的回复。自动重试前用空的 `text` 撤回未写完的增量，
 * `retryAt` 是 Pi 预计再次请求模型的时间（Unix 毫秒），断线补发时仍沿用原时间。
 * `tool_end.output` 是公开工具返回的文字，其他工具传空字符串。
 * `tool_start.args` 是模型填的参数，不校验，原样转交；没有这个字段也通过。
 */
export const jobEventSchema = z.discriminatedUnion("kind", [
  looseObject({ kind: z.literal("context"), sample: contextSampleSchema }),
  // accepted 只表示开始准备插话，applied 在消息入会话并开始请求模型时发出。
  looseObject({
    kind: z.literal("input"),
    messageId: z.string().min(1),
    state: z.enum(["accepted", "applied"]),
  }),
  looseObject({ kind: z.literal("delta"), text: z.string() }),
  looseObject({ kind: z.literal("text"), text: z.string(), retryAt: count.optional() }),
  looseObject({
    kind: z.literal("tool_start"),
    id: z.string(),
    name: z.string(),
    // `z.unknown()` 要求键存在，加 `.optional()` 才放过没有 `args` 的事件。
    args: z.unknown().optional(),
  }),
  // 大段公开文字按序号分开发，tool_end 收尾。中途退出时从第 0 段重新发送。
  looseObject({
    kind: z.literal("tool_chunk"),
    id: z.string(),
    index: count,
    output: z.string().max(2_000_000),
  }),
  looseObject({
    kind: z.literal("tool_end"),
    id: z.string(),
    ok: z.boolean(),
    output: z.string(),
  }),
]);

/** 任务执行中的一条事件，各种类见 `jobEventSchema`。 */
export type JobEvent = z.infer<typeof jobEventSchema>;

/** 任务的一条事件，`seq` 从 1 开始，同一任务内递增。 */
export const eventMessageSchema = looseObject({
  type: z.literal("event"),
  jobId: z.string(),
  seq: count,
  event: jobEventSchema,
});

/** 任务的一条事件消息，见 `eventMessageSchema`。 */
export type EventMessage = z.infer<typeof eventMessageSchema>;

/** 任务结束，是这个任务的最后一条消息。`memory`（Bot 记忆）只在本次任务修改了记忆时带上全文。 */
export const doneSchema = looseObject({
  type: z.literal("done"),
  jobId: z.string(),
  seq: count,
  status: jobStatusSchema,
  error: z.string().optional(),
  memory: z.string().optional(),
});

/** 任务结束的消息，见 `doneSchema`。 */
export type Done = z.infer<typeof doneSchema>;

/** server 已收到任务的 `done`，runner 可以丢掉这个任务的缓存。 */
export const ackSchema = looseObject({ type: z.literal("ack"), jobId: z.string() });

/** server 已收到 `done` 的回复，见 `ackSchema`。 */
export type Ack = z.infer<typeof ackSchema>;
