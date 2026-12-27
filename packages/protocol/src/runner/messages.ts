/**
 * runner ↔ server 的消息（PRD 6.3 节）和解析它们的入口函数。消息都是 WebSocket 上的一条 JSON，用 `type` 区分；
 * 每种消息的 schema 在同目录按领域分的文件里。模型请求不走这里，走 HTTP 的 `/api/stream`。
 *
 * 校验只管字段齐不齐、类型对不对。cron 写得对不对、时间是否已经过去这类要看内容的检查留给 server 的处理函数：
 * 那里能把原因回给模型，而这里校验不过的消息只会被丢掉。
 *
 * 解析结果是 zod 新建的对象，不是 `JSON.parse` 出来的那个。各层对象都用 `looseObject`，没列出的字段原样留着，
 * 只有键名是 `__proto__` 的字段例外：zod 不把它复制进结果（复制进去会换掉结果对象的原型），`z.record` 里这个键的值也不校验。
 */
import { z } from "zod";
import { callSchema, resultSchema } from "./call.ts";
import { ackSchema, doneSchema, eventMessageSchema } from "./events.ts";
import { helloSchema, welcomeSchema } from "./handshake.ts";
import { abortSchema, jobSchema, steerSchema } from "./job.ts";

/** runner 发给 server 的消息：`hello`、`event`、`done`、`call`。别的 `type` 不通过。 */
export const runnerMessageSchema = z.discriminatedUnion("type", [
  helloSchema,
  eventMessageSchema,
  doneSchema,
  callSchema,
  z.strictObject({
    type: z.literal("call.cancel"),
    jobId: z.string().min(1),
    callId: z.string().min(1),
  }),
]);

/** runner 发给 server 的消息。 */
export type RunnerMessage = z.infer<typeof runnerMessageSchema>;

/** server 发给 runner 的消息：`welcome`、`job`、`steer`、`abort`、`ack`、`result`。别的 `type` 不通过。 */
export const serverMessageSchema = z.discriminatedUnion("type", [
  welcomeSchema,
  jobSchema,
  steerSchema,
  abortSchema,
  ackSchema,
  resultSchema,
]);

/** server 发给 runner 的消息。 */
export type ServerMessage = z.infer<typeof serverMessageSchema>;

function parse<T>(text: string, schema: z.ZodType<T>): T | undefined {
  let value: unknown;
  try {
    value = JSON.parse(text);
  } catch {
    // 不是 JSON，按格式不对处理
    return undefined;
  }
  const result = schema.safeParse(value);
  return result.success ? result.data : undefined;
}

/**
 * 解析 runner 发来的一条消息。内容来自网络，不可信。
 * 不检查 `hello.protocol` 是否等于 `PROTOCOL_VERSION`，由调用方检查并给出拒绝原因。
 * @param text WebSocket 收到的原始文本
 * @returns 字段齐全、类型正确的消息；否则返回 `undefined`
 */
export function parseRunnerMessage(text: string): RunnerMessage | undefined {
  return parse(text, runnerMessageSchema);
}

/**
 * 解析 server 发来的一条消息。
 * @param text WebSocket 收到的原始文本
 * @returns 字段齐全、类型正确的消息；否则返回 `undefined`
 */
export function parseServerMessage(text: string): ServerMessage | undefined {
  return parse(text, serverMessageSchema);
}
