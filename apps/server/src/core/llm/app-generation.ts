/**
 * 应用只需要一次有边界的文本推理，不装配普通 Runner 的会话、设备和工具。
 * 模型凭证和提供方错误留在 Server。每次调用都从新上下文开始。
 */
import { randomUUID } from "node:crypto";
import { AppError } from "#core/errors.ts";
import type { Models } from "./llm.ts";

/** 只返回最终文字。中止或上游失败时不返回部分内容和内部错误。 */
export async function generateAppText(
  models: Models,
  ref: string,
  prompt: string,
  role: string,
  signal: AbortSignal,
) {
  const slash = ref.indexOf("/");
  const model = models.getModel(ref.slice(0, slash), ref.slice(slash + 1));
  if (!model) throw new AppError("conflict", "应用使用的模型不可用");
  try {
    const stream = models.streamSimple(
      model,
      {
        systemPrompt: role,
        messages: [{ role: "user", content: prompt, timestamp: Date.now() }],
      },
      {
        signal,
        maxTokens: 2048,
        maxRetries: 0,
        sessionId: randomUUID(),
        disableContinuation: true,
        cacheRetention: "none",
      },
    );
    const reply = await stream.result();
    if (reply.stopReason === "error" || reply.stopReason === "aborted")
      throw new Error("没有可交付的回复");
    return { text: reply.content.map((part) => (part.type === "text" ? part.text : "")).join("") };
  } catch {
    throw new AppError("conflict", "应用调用模型失败，请检查模型配置或稍后重试");
  }
}
