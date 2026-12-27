/**
 * 每次模型请求只记录分项计数。没有提示词、工具参数、原文、文件名或凭证。输入用量含缓存读写，
 * estimated 是请求前估算，不能和跨请求的计费用量相加。
 */
import { z } from "zod";

const amount = z.number().int().nonnegative();

/** 一次请求的估算、实际用量及任务内累积的检索计数。 */
export const contextSampleSchema = z.strictObject({
  request: amount,
  kind: z.enum(["main", "summary", "continue"]),
  window: amount,
  system: amount,
  tools: amount,
  history: amount,
  results: amount,
  images: amount,
  reserved: amount,
  estimated: amount,
  input: amount,
  output: amount,
  cacheRead: amount,
  cacheWrite: amount,
  elapsedMs: amount,
  compactions: amount,
  reason: z.enum(["history", "fixed", "usage"]).optional(),
  searches: amount,
  matches: amount,
  reads: amount,
  readHits: amount,
  warnings: amount,
});

/** 模型实际用量缺失时各项为零，界面使用 estimated。 */
export type ContextSample = z.infer<typeof contextSampleSchema>;
